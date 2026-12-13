import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  LogIn,
  MessageSquareText,
  Play,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  brandDomainCited,
  detectMentions,
  extractUrls,
  firstPosition,
} from '../../analysis/engine.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { toSafeHttpUrl } from '../../analysis/urlSafety.ts';
import {
  CACHE_HOURS,
  DAILY_LIVE_ANSWER_CAP,
  GEMINI_CONCURRENCY,
  MAX_PROMPTS_PER_RUN,
  MAX_SAMPLES_PER_PROMPT,
  USE_GROUNDING,
} from '../../config/limits.ts';
import { EntityHighlightedText } from '../components/EntityHighlightedText.tsx';
import { HonestLimitsBanner } from '../components/HonestLimitsBanner.tsx';
import { ModeTag } from '../components/ModeTag.tsx';
import {
  EmptyStateIllustration,
  MagneticButton,
  MotionProgressBar,
  MotionSurface,
} from '../components/MotionPrimitives.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import {
  applyRunStreamEvent,
  formatBatchCompletionSummary,
  formatErrorWithCode,
  getRunItemStatusLabel,
  slotKey,
  type CircuitBreakerInfo,
  type RunItemResult,
  type StructuredErrorInfo,
} from './runStreamState.ts';

export interface QuotaResponse {
  dateUtc: string;
  used: number;
  cap: number;
  remaining: number;
  resetsAtUtc: string;
  config?: {
    model: string;
    fallbackModel?: string;
    thinking?: string;
    thinkingApplied?: string;
    timeoutMs?: number;
    useGrounding: boolean;
    cacheHours: number;
    maxPromptsPerRun: number;
    maxSamplesPerPrompt: number;
    dailyLiveAnswerCap: number;
    concurrency: number;
    minIntervalMs?: number;
  };
  circuitBreaker?: CircuitBreakerInfo;
}

interface HealthCheckResponse {
  ok: boolean;
  code: string;
  retryable?: boolean;
  retryAfterSeconds?: number | null;
  userMessage?: string;
  error?: string;
  model?: string;
  thinkingSetting?: string;
  thinkingApplied?: string;
  timeoutMs?: number;
  durationMs?: number;
  lastMeasuredLatencyMs?: number | null;
  circuitBreaker?: CircuitBreakerInfo;
}

interface RunApiResponse {
  batchId: string;
  engine: string;
  engineLabel: string;
  requestedMode: 'live_web' | 'model_memory';
  quota: QuotaResponse;
  circuitBreaker?: CircuitBreakerInfo;
  summary: {
    total: number;
    succeeded: number;
    reused: number;
    failed: number;
    fallbackCount: number;
    primaryFailureCode?: string | null;
    stoppedEarly?: boolean;
  };
  items: RunItemResult[];
}

export interface AskLiveSample {
  sampleNumber: number;
  status: 'succeeded' | 'failed';
  mode?: 'live_web' | 'model_memory';
  model?: string;
  text?: string;
  urls?: string[];
  fallbackReason?: string;
  error?: string;
  errorCode?: string;
  structuredError?: StructuredErrorInfo;
  stoppedEarly?: boolean;
}

interface AskLiveResponse {
  batchId: string;
  engine: string;
  engineLabel: string;
  question: string;
  requestedMode: 'live_web' | 'model_memory';
  quota: QuotaResponse;
  circuitBreaker?: CircuitBreakerInfo;
  summary: {
    total: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    primaryFailureCode?: string | null;
    stoppedEarly?: boolean;
  };
  samples: AskLiveSample[];
}

interface RunViewProps {
  project: SightlineProject;
  projectId: string | null;
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  onSignIn: () => void;
  onGoToSetup: () => void;
  onGoToAnswers: () => void;
  onGoToDashboard: () => void;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
  onSaveAskLiveToProject: (payload: {
    question: string;
    batchId: string;
    samples: Array<{
      sampleNumber: number;
      mode: 'live_web' | 'model_memory';
      model?: string;
      text: string;
      urls?: string[];
      fallbackReason?: string;
    }>;
  }) => Promise<{ createdPrompt: boolean; savedCount: number }>;
}

export function RunView({
  project,
  projectId,
  isSignedIn,
  isMockMode,
  getIdToken,
  onSignIn,
  onGoToSetup,
  onGoToAnswers,
  onGoToDashboard,
  onInspectEvidence,
  onSaveAskLiveToProject,
}: RunViewProps) {
  const { notify } = useToast();
  // Shared quota state fetched from server-side GET /api/quota
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  // Diagnostic connection check state (GET /api/health/gemini)
  const [healthChecking, setHealthChecking] = useState(false);
  const [healthResult, setHealthResult] = useState<HealthCheckResponse | null>(null);

  // Batch Run state
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    project.prompts.slice(0, Math.min(3, MAX_PROMPTS_PER_RUN)).map((p) => p.id)
  );
  const [samplesPerPrompt, setSamplesPerPrompt] = useState<number>(2);
  const [reuseRecentAnswers, setReuseRecentAnswers] = useState<boolean>(false);

  const [batchRunning, setBatchRunning] = useState(false);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [batchItems, setBatchItems] = useState<RunItemResult[]>([]);
  const [completedCount, setCompletedCount] = useState(0);
  const [totalPlannedCount, setTotalPlannedCount] = useState(0);

  // Ask-it-live state (ephemeral by default with optional Save to project)
  const [askQuestion, setAskQuestion] = useState('');
  const [askSamples, setAskSamples] = useState<number>(3);
  const [askRunning, setAskRunning] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askResult, setAskResult] = useState<AskLiveResponse | null>(null);
  const [askSaving, setAskSaving] = useState(false);
  const [askSaveFeedback, setAskSaveFeedback] = useState<string | null>(null);
  const [askSavedBatchId, setAskSavedBatchId] = useState<string | null>(null);

  // Keep selected prompt IDs valid when prompts change
  useEffect(() => {
    setSelectedIds((prev) => {
      const validIds = new Set(project.prompts.map((p) => p.id));
      const kept = prev.filter((id) => validIds.has(id)).slice(0, MAX_PROMPTS_PER_RUN);
      if (kept.length > 0) return kept;
      return project.prompts.slice(0, Math.min(3, MAX_PROMPTS_PER_RUN)).map((p) => p.id);
    });
  }, [project.prompts]);

  const fetchQuota = useCallback(async () => {
    if (!isSignedIn) {
      setQuota(null);
      setQuotaError(null);
      return;
    }
    setQuotaLoading(true);
    setQuotaError(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/quota', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as QuotaResponse & { error?: string };
      if (!res.ok) {
        setQuotaError(data.error || 'Unable to load daily quota right now.');
        return;
      }
      setQuota(data);
    } catch {
      setQuotaError('Unable to reach /api/quota. Check your connection and try again.');
    } finally {
      setQuotaLoading(false);
    }
  }, [isSignedIn, getIdToken]);

  useEffect(() => {
    void fetchQuota();
  }, [fetchQuota]);

  const handleCheckConnection = async () => {
    if (!isSignedIn || healthChecking) return;
    setHealthChecking(true);
    try {
      const token = await getIdToken();
      if (!token) {
        setHealthResult({
          ok: false,
          code: 'AUTH_REQUIRED',
          userMessage: 'Sign in with Google to check the Gemini connection.',
        });
        return;
      }
      const res = await fetch('/api/health/gemini', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => ({}))) as Partial<HealthCheckResponse>;
      if (data.circuitBreaker) {
        setQuota((prev) => (prev ? { ...prev, circuitBreaker: data.circuitBreaker } : prev));
      }
      setHealthResult((prev) => {
        const measured =
          typeof data.lastMeasuredLatencyMs === 'number'
            ? data.lastMeasuredLatencyMs
            : typeof data.durationMs === 'number' && data.durationMs > 0
              ? data.durationMs
              : prev?.lastMeasuredLatencyMs ?? null;
        return {
          ok: Boolean(data.ok && res.ok),
          code: data.code ?? (res.ok ? 'OK' : 'UNKNOWN'),
          retryable: data.retryable,
          retryAfterSeconds: data.retryAfterSeconds ?? null,
          userMessage:
            data.userMessage ??
            data.error ??
            (res.ok ? 'Gemini connection OK.' : 'Unable to check Gemini connection.'),
          model: data.model ?? quota?.config?.model,
          thinkingSetting: data.thinkingSetting ?? quota?.config?.thinking,
          thinkingApplied: data.thinkingApplied ?? quota?.config?.thinkingApplied,
          timeoutMs: data.timeoutMs ?? quota?.config?.timeoutMs,
          durationMs: data.durationMs,
          lastMeasuredLatencyMs: measured,
          circuitBreaker: data.circuitBreaker,
        };
      });
    } catch {
      setHealthResult({
        ok: false,
        code: 'NETWORK',
        userMessage: 'Could not reach /api/health/gemini. Check your network connection.',
      });
    } finally {
      setHealthChecking(false);
    }
  };

  const activeGrounding = quota?.config?.useGrounding ?? USE_GROUNDING;
  const activeConcurrency = quota?.config?.concurrency ?? GEMINI_CONCURRENCY;
  const targetMode: 'live_web' | 'model_memory' = activeGrounding ? 'live_web' : 'model_memory';
  const usedToday = quota?.used ?? 0;
  const capToday = quota?.cap ?? DAILY_LIVE_ANSWER_CAP;
  const remainingToday = quota?.remaining ?? capToday;
  const cacheHours = quota?.config?.cacheHours ?? CACHE_HOURS;
  const circuitBreaker = quota?.circuitBreaker;
  const isCoolingDown = Boolean(circuitBreaker?.open);

  // Estimate how many answers could be reused from cache when checkbox is checked
  const estimatedBatchReuseCount = useMemo(() => {
    if (!reuseRecentAnswers) return 0;
    const cutoffMs = Date.now() - cacheHours * 60 * 60 * 1000;
    let reusable = 0;
    for (const pid of selectedIds) {
      const matching = project.answers.filter((a) => {
        if (a.promptId !== pid) return false;
        if (a.engineLabel !== 'Gemini') return false;
        if (a.mode !== targetMode) return false;
        const ts = Date.parse(a.capturedAt);
        return Number.isFinite(ts) && ts >= cutoffMs;
      }).length;
      reusable += Math.min(samplesPerPrompt, matching);
    }
    return reusable;
  }, [reuseRecentAnswers, selectedIds, samplesPerPrompt, project.answers, targetMode, cacheHours]);

  const totalBatchAnswers = selectedIds.length * samplesPerPrompt;
  const estimatedBatchLiveCost = Math.max(0, totalBatchAnswers - estimatedBatchReuseCount);
  const batchExceedsRemaining = isSignedIn && quota !== null && estimatedBatchLiveCost > remainingToday;

  const askExceedsRemaining = isSignedIn && quota !== null && askSamples > remainingToday;

  const togglePrompt = (promptId: string) => {
    setBatchError(null);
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

  /**
   * Streams NDJSON progress events from POST /api/run?stream=1 and invokes onEvent per line.
   */
  const executeRunStream = async (
    payload: Record<string, unknown>,
    handlers: {
      onStart: (ev: {
        batchId: string;
        total: number;
        items: Array<{ promptId: string; promptText: string; sampleNumber: number }>;
      }) => void;
      onItemStart: (ev: { index: number; promptId: string; sampleNumber: number }) => void;
      onItem: (ev: { index: number; completed: number; total: number; item: RunItemResult }) => void;
      onDone: (result: RunApiResponse) => void;
    }
  ): Promise<void> => {
    const token = await getIdToken();
    if (!token) {
      throw new Error('Sign in with Google to run server-side Gemini checks.');
    }

    const res = await fetch('/api/run?stream=1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        errorCode?: string;
        userMessage?: string;
        structuredError?: StructuredErrorInfo;
        quota?: QuotaResponse;
      };
      if (data.quota) setQuota(data.quota);
      throw new Error(formatErrorWithCode(data));
    }

    // Standard JSON fallback if proxy buffered/non-ndjson
    if (!contentType.includes('ndjson') || !res.body) {
      const data = (await res.json()) as RunApiResponse;
      if (data.quota) {
        setQuota({
          ...data.quota,
          circuitBreaker: data.circuitBreaker ?? data.quota.circuitBreaker,
        });
      }
      handlers.onDone(data);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const ev = JSON.parse(trimmed) as
        | {
            type: 'start';
            batchId: string;
            total: number;
            items: Array<{ promptId: string; promptText: string; sampleNumber: number }>;
          }
        | { type: 'item_start'; index: number; promptId: string; sampleNumber: number }
        | { type: 'item'; index: number; completed: number; total: number; item: RunItemResult }
        | { type: 'done'; result: RunApiResponse }
        | { type: 'error'; error: string; structuredError?: StructuredErrorInfo };

      if (ev.type === 'start') {
        handlers.onStart(ev);
      } else if (ev.type === 'item_start') {
        handlers.onItemStart(ev);
      } else if (ev.type === 'item') {
        handlers.onItem(ev);
      } else if (ev.type === 'done') {
        if (ev.result.quota) {
          setQuota({
            ...ev.result.quota,
            circuitBreaker: ev.result.circuitBreaker ?? ev.result.quota.circuitBreaker,
          });
        }
        handlers.onDone(ev.result);
      } else if (ev.type === 'error') {
        throw new Error(formatErrorWithCode({ error: ev.error, structuredError: ev.structuredError }));
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    if (buffer.trim()) {
      processLine(buffer);
    }
  };

  const handleStartBatch = async () => {
    if (!isSignedIn || !projectId || isMockMode) return;
    if (selectedIds.length === 0) {
      setBatchError('Select at least 1 prompt before starting a live run.');
      return;
    }

    setBatchError(null);
    setBatchRunning(true);
    setCompletedCount(0);
    setTotalPlannedCount(totalBatchAnswers);
    setActiveBatchId(null);

    try {
      await executeRunStream(
        {
          projectId,
          promptIds: selectedIds,
          samplesPerPrompt,
          reuseRecentAnswers,
        },
        {
          onStart: (ev) => {
            setActiveBatchId(ev.batchId);
            setTotalPlannedCount(ev.total);
            setCompletedCount(0);
            setBatchItems((prev) => applyRunStreamEvent(prev, { type: 'start', ...ev }));
          },
          onItemStart: (ev) => {
            setBatchItems((prev) => applyRunStreamEvent(prev, { type: 'item_start', ...ev }));
          },
          onItem: (ev) => {
            setCompletedCount(ev.completed);
            setTotalPlannedCount(ev.total);
            setBatchItems((prev) => applyRunStreamEvent(prev, { type: 'item', ...ev }));
          },
          onDone: (result) => {
            setActiveBatchId(result.batchId);
            setBatchItems((prev) => applyRunStreamEvent(prev, { type: 'done', result }));
            setCompletedCount(result.items.length);
            setTotalPlannedCount(result.items.length);
            const summaryLine = formatBatchCompletionSummary(result.items);
            if (result.summary.failed > 0) {
              notify({
                tone: 'warning',
                title: 'Batch completed with failures',
                message: `${summaryLine}. Saved answers are kept in your project.`,
              });
            } else {
              notify({
                tone: 'success',
                title: 'Live batch saved',
                message: summaryLine,
              });
            }
          },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run Gemini Flash right now.';
      setBatchError(msg);
      const isCap = /cap|limit|remaining|daily|cooling down/i.test(msg);
      notify({
        tone: isCap ? 'warning' : 'error',
        title: isCap ? 'Live run paused or capped' : 'Live run error',
        message: msg,
      });
    } finally {
      setBatchRunning(false);
    }
  };

  const failedItems = useMemo(
    () => batchItems.filter((item) => item.status === 'failed'),
    [batchItems]
  );
  const succeededItems = useMemo(
    () => batchItems.filter((item) => item.status === 'succeeded'),
    [batchItems]
  );
  const reusedItems = useMemo(
    () => batchItems.filter((item) => item.status === 'reused'),
    [batchItems]
  );
  const fallbackItemsCount = useMemo(
    () => batchItems.filter((item) => Boolean(item.fallbackReason)).length,
    [batchItems]
  );
  const batchSummaryLine = useMemo(() => formatBatchCompletionSummary(batchItems), [batchItems]);

  const handleRetryFailed = async () => {
    if (!isSignedIn || !projectId || isMockMode || failedItems.length === 0) return;

    setBatchError(null);
    setRetryingFailed(true);
    const retryPayload = failedItems.map((f) => ({
      promptId: f.promptId,
      sampleNumber: f.sampleNumber,
    }));

    // Mark only the failed slots back to queued while leaving succeeded answers untouched
    const retrySlotSet = new Set(retryPayload.map((r) => slotKey(r.promptId, r.sampleNumber)));
    setBatchItems((prev) =>
      prev.map((item) =>
        item.status === 'failed' && retrySlotSet.has(slotKey(item.promptId, item.sampleNumber))
          ? {
              ...item,
              status: 'queued',
              error: undefined,
              errorCode: undefined,
              structuredError: undefined,
              stoppedEarly: undefined,
            }
          : item
      )
    );

    const alreadyDoneCount = batchItems.length - retryPayload.length;
    setCompletedCount(alreadyDoneCount);
    setTotalPlannedCount(batchItems.length);

    try {
      await executeRunStream(
        {
          projectId,
          retryItems: retryPayload,
        },
        {
          onStart: () => {
            // Keep existing succeeded items intact
          },
          onItemStart: (ev) => {
            setBatchItems((prev) =>
              applyRunStreamEvent(prev, { type: 'item_start', ...ev }, { matchBySlot: true })
            );
          },
          onItem: (ev) => {
            setCompletedCount(alreadyDoneCount + ev.completed);
            setBatchItems((prev) =>
              applyRunStreamEvent(prev, { type: 'item', ...ev }, { matchBySlot: true })
            );
          },
          onDone: (result) => {
            setBatchItems((prev) =>
              applyRunStreamEvent(prev, { type: 'done', result }, { matchBySlot: true })
            );
            setCompletedCount(batchItems.length);
          },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to retry failed items right now.';
      setBatchError(msg);
      // Restore failed state on any slots still marked queued/running if request aborted
      setBatchItems((prev) =>
        prev.map((item) =>
          item.status === 'queued' || item.status === 'running'
            ? { ...item, status: 'failed', error: msg }
            : item
        )
      );
    } finally {
      setRetryingFailed(false);
    }
  };

  const handleAskLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn) return;
    const trimmed = askQuestion.trim();
    if (!trimmed) {
      setAskError('Enter a question to test live.');
      return;
    }

    setAskError(null);
    setAskSaveFeedback(null);
    setAskSavedBatchId(null);
    setAskRunning(true);

    try {
      const token = await getIdToken();
      if (!token) {
        setAskError('Sign in with Google to run Ask-it-live.');
        return;
      }

      const res = await fetch('/api/ask-live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: trimmed,
          samples: askSamples,
          brandDomain: project.brand.domain || undefined,
        }),
      });

      const data = (await res.json()) as Partial<AskLiveResponse> & {
        error?: string;
        code?: string;
        errorCode?: string;
        userMessage?: string;
        structuredError?: StructuredErrorInfo;
        quota?: QuotaResponse;
      };

      if (data.quota) {
        setQuota({
          ...data.quota,
          circuitBreaker: data.circuitBreaker ?? data.quota.circuitBreaker,
        });
      }

      if (!res.ok) {
        const msg = formatErrorWithCode(data);
        setAskError(msg);
        const isCap = /cap|limit|remaining|daily|cooling down/i.test(msg);
        notify({
          tone: isCap ? 'warning' : 'error',
          title: isCap ? 'Ask-it-live paused or capped' : 'Ask-it-live error',
          message: msg,
        });
        return;
      }

      setAskResult(data as AskLiveResponse);
    } catch {
      const msg = 'Network error while calling /api/ask-live. Please try again. [NETWORK]';
      setAskError(msg);
      notify({ tone: 'error', title: 'Network error', message: msg });
    } finally {
      setAskRunning(false);
    }
  };

  const handleSaveAskLive = async () => {
    if (!askResult || !projectId || isMockMode) return;
    const succeeded = askResult.samples.filter(
      (s): s is AskLiveSample & { mode: 'live_web' | 'model_memory'; text: string } =>
        s.status === 'succeeded' && Boolean(s.mode) && Boolean(s.text)
    );
    if (succeeded.length === 0) return;

    setAskSaving(true);
    setAskSaveFeedback(null);
    setAskError(null);
    try {
      const res = await onSaveAskLiveToProject({
        question: askResult.question,
        batchId: askResult.batchId,
        samples: succeeded.map((s) => ({
          sampleNumber: s.sampleNumber,
          mode: s.mode,
          model: s.model,
          text: s.text,
          urls: s.urls,
          fallbackReason: s.fallbackReason,
        })),
      });
      setAskSavedBatchId(askResult.batchId);
      const feedback = res.createdPrompt
        ? `Saved prompt and ${res.savedCount} ${res.savedCount === 1 ? 'answer' : 'answers'} to your project.`
        : `Saved ${res.savedCount} ${res.savedCount === 1 ? 'answer' : 'answers'} under the matching project prompt.`;
      setAskSaveFeedback(feedback);
      notify({ tone: 'success', title: 'Saved Ask-it-live answers', message: feedback });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save Ask-it-live answers.';
      setAskError(msg);
      notify({ tone: 'error', title: 'Save failed', message: msg });
    } finally {
      setAskSaving(false);
    }
  };

  const savedAndReusedIds = useMemo(
    () =>
      batchItems
        .map((i) => i.answerId)
        .filter((id): id is string => Boolean(id)),
    [batchItems]
  );

  const progressPct =
    totalPlannedCount > 0 ? (completedCount / totalPlannedCount) * 100 : 0;

  return (
    <MotionSurface className="space-y-10">
      {/* Page Header + Server-Enforced Quota Bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ModeTag mode={targetMode} showPrefix />
            <span aria-hidden="true" className="text-[var(--text-muted)]">
              ·
            </span>
            <span className="font-mono-data text-xs text-[var(--text-muted)]">
              Server-side Gemini Flash · cap enforced on server
            </span>
          </div>
          <h1 className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Run live checks &amp; Ask-it-live
          </h1>
          <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
            Run capped batches against your configured prompts with live progress, or test any
            ad-hoc buyer question side by side. Every live call executes on the server and counts
            against your daily {capToday}-answer limit.
          </p>
        </div>

        {isSignedIn && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCheckConnection()}
              disabled={healthChecking}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Activity
                className={`h-3.5 w-3.5 ${healthChecking ? 'animate-pulse text-[var(--accent)]' : ''}`}
                aria-hidden="true"
              />
              <span>{healthChecking ? 'Checking…' : 'Check connection'}</span>
            </button>

            <div className="flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5">
              <div className="text-right">
                <p className="font-mono-data text-xs font-medium text-[var(--text-primary)]">
                  Daily quota: {usedToday} of {capToday} used
                </p>
                <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                  {remainingToday} left today · resets 00:00 UTC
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
          </div>
        )}
      </div>

      {healthResult && (
        <div
          role={healthResult.ok ? 'status' : 'alert'}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border px-4 py-3 text-xs ${
            healthResult.ok
              ? 'border-[var(--signal-present)]/45 bg-[var(--bg-surface)] text-[var(--signal-present)]'
              : 'border-[var(--signal-absent)]/50 bg-[var(--bg-surface)] text-[var(--signal-absent)]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {healthResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <p>
                {healthResult.ok ? (
                  <>
                    <strong className="font-mono-data font-semibold">OK</strong> —{' '}
                    {healthResult.userMessage || 'Gemini connection succeeded.'}
                  </>
                ) : (
                  formatErrorWithCode({
                    userMessage: healthResult.userMessage,
                    error: healthResult.error,
                    code: healthResult.code,
                  })
                )}
              </p>
              <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                Model: {healthResult.model ?? quota?.config?.model ?? 'configured'} · Thinking:{' '}
                {healthResult.thinkingSetting ?? quota?.config?.thinking ?? 'lowest'}
                {healthResult.thinkingApplied ? ` (${healthResult.thinkingApplied})` : ''} · Last
                latency:{' '}
                {typeof healthResult.lastMeasuredLatencyMs === 'number'
                  ? `${healthResult.lastMeasuredLatencyMs}ms`
                  : typeof healthResult.durationMs === 'number' && healthResult.durationMs > 0
                    ? `${healthResult.durationMs}ms`
                    : '—'}
              </p>
            </div>
          </div>
          {!healthResult.ok && (
            <button
              type="button"
              onClick={onGoToAnswers}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
            >
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Paste answers instead</span>
            </button>
          )}
        </div>
      )}

      {isCoolingDown && circuitBreaker && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--signal-caution)]/60 bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-primary)]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-caution)]"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold">Gemini is cooling down</strong> after consecutive
              upstream errors. New live calls are paused for{' '}
              <span className="font-mono-data">{circuitBreaker.cooldownRemainingSeconds}s</span>.
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToAnswers}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
          >
            <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Paste answers instead</span>
          </button>
        </div>
      )}

      {quotaError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--signal-absent)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{quotaError}</span>
        </div>
      )}

      {/* Signed-out gate banner */}
      {!isSignedIn && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <EmptyStateIllustration variant="run" allowFloat />
            <div className="max-w-[60ch]">
              <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
                Sign in required for server-side live runs
              </h2>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                Live Gemini Flash batches and Ask-it-live require a signed-in account so your daily{' '}
                <span className="font-mono-data">{DAILY_LIVE_ANSWER_CAP}</span>-answer cap is
                tracked privately on the server. Guest mode continues to support pasted answers and
                JSON export/import.
              </p>
            </div>
          </div>
          <MagneticButton
            type="button"
            onClick={onSignIn}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign in with Google</span>
          </MagneticButton>
        </section>
      )}

      {/* SECTION 1: BATCH RUN */}
      <section
        aria-labelledby="batch-run-heading"
        className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <h2
              id="batch-run-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              01. Batch run on project prompts
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Pick up to {MAX_PROMPTS_PER_RUN} prompts and 1–{MAX_SAMPLES_PER_PROMPT} samples per
              prompt. Succeeded answers are saved immediately as each call completes.
            </p>
          </div>
          {project.answers.length > 0 && (
            <button
              type="button"
              onClick={onGoToDashboard}
              className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
            >
              View Dashboard &amp; Variance →
            </button>
          )}
        </div>

        {!isSignedIn ? (
          <p className="text-xs text-[var(--text-muted)]">
            Sign in above to configure and launch a batch run.
          </p>
        ) : isMockMode || !projectId ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-3.5 text-xs text-[var(--text-secondary)]">
            <span>
              {isMockMode
                ? 'Exit Mock Mode to run live checks against one of your saved Firestore projects.'
                : 'Save your brand and prompts in Setup first so live answers have a project to attach to.'}
            </span>
            {!isMockMode && (
              <button
                type="button"
                onClick={onGoToSetup}
                className="min-h-[34px] rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
              >
                Open Setup
              </button>
            )}
          </div>
        ) : project.prompts.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-3.5 text-xs text-[var(--text-secondary)]">
            <span>Add at least one target prompt in Setup before running a batch.</span>
            <button
              type="button"
              onClick={onGoToSetup}
              className="min-h-[34px] rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              Add prompts in Setup
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Prompt picker */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Target prompts (up to {MAX_PROMPTS_PER_RUN} per live run)
                </span>
                <span className="font-mono-data text-xs text-[var(--text-muted)]">
                  {selectedIds.length} of {MAX_PROMPTS_PER_RUN} selected
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {project.prompts.map((prompt) => {
                  const checked = selectedIds.includes(prompt.id);
                  const disabled =
                    (!checked && selectedIds.length >= MAX_PROMPTS_PER_RUN) ||
                    batchRunning ||
                    retryingFailed;
                  return (
                    <label
                      key={prompt.id}
                      className={`flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3 py-2.5 text-xs transition-colors duration-150 ${
                        checked
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30 text-[var(--text-primary)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                      } ${disabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => togglePrompt(prompt.id)}
                        className="mt-0.5 accent-[var(--accent)]"
                      />
                      <span className="leading-snug">{prompt.text}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Samples selector + Reuse toggle */}
            <div className="flex flex-wrap items-center gap-5 border-t border-[var(--border-hairline)] pt-4">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="run-samples-per-prompt"
                  className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap"
                >
                  Samples per prompt
                </label>
                <select
                  id="run-samples-per-prompt"
                  value={samplesPerPrompt}
                  disabled={batchRunning || retryingFailed}
                  onChange={(e) => setSamplesPerPrompt(Number(e.target.value))}
                  className="font-mono-data min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                >
                  {Array.from({ length: MAX_SAMPLES_PER_PROMPT }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'sample' : 'samples'}
                    </option>
                  ))}
                </select>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={reuseRecentAnswers}
                  disabled={batchRunning || retryingFailed}
                  onChange={(e) => setReuseRecentAnswers(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>
                  Reuse recent answers (last{' '}
                  <span className="font-mono-data">{cacheHours}h</span>, same account)
                </span>
              </label>
            </div>

            {/* Pre-run Estimate Bar */}
            <div
              className={`flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border px-4 py-3.5 sm:flex-row sm:items-center ${
                batchExceedsRemaining
                  ? 'border-[var(--signal-caution)] bg-[var(--accent-soft)]/35'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
              }`}
            >
              <div className="space-y-1">
                <p className="font-mono-data text-sm font-medium text-[var(--text-primary)]">
                  This uses {estimatedBatchLiveCost}{' '}
                  {estimatedBatchLiveCost === 1 ? 'answer' : 'answers'}; you have {remainingToday}{' '}
                  left today
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {reuseRecentAnswers && estimatedBatchReuseCount > 0 ? (
                    <>
                      <span className="font-mono-data">{estimatedBatchReuseCount}</span> matching{' '}
                      {estimatedBatchReuseCount === 1 ? 'answer' : 'answers'} from the last{' '}
                      <span className="font-mono-data">{cacheHours}h</span> will be reused without
                      using quota.
                    </>
                  ) : batchExceedsRemaining ? (
                    remainingToday === 0 ? (
                      'Daily live answer cap reached. Enable "Reuse recent answers", paste chat answers, or try again after 00:00 UTC.'
                    ) : (
                      `Reduce prompts or samples to ${remainingToday} or fewer (or enable "Reuse recent answers").`
                    )
                  ) : (
                    <>
                      {selectedIds.length} {selectedIds.length === 1 ? 'prompt' : 'prompts'} ×{' '}
                      {samplesPerPrompt} {samplesPerPrompt === 1 ? 'sample' : 'samples'} ·
                      concurrency {activeConcurrency} · saved as <ModeTag mode={targetMode} />
                    </>
                  )}
                </p>
              </div>

              <MagneticButton
                type="button"
                disabled={batchRunning || retryingFailed || selectedIds.length === 0}
                onClick={() => void handleStartBatch()}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {batchRunning
                    ? `Running (${completedCount}/${totalPlannedCount})…`
                    : `Start live run (${estimatedBatchLiveCost})`}
                </span>
              </MagneticButton>
            </div>

            {batchError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--signal-absent)]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{batchError}</span>
                </div>
                <button
                  type="button"
                  onClick={onGoToAnswers}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Paste answers instead</span>
                </button>
              </div>
            )}

            {/* Live Progress & Per-Item Results */}
            {batchItems.length > 0 && (
              <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                      {!batchRunning && !retryingFailed && failedItems.length === 0 ? (
                        <CheckCircle2
                          className="h-4 w-4 text-[var(--signal-present)] shrink-0"
                          aria-hidden="true"
                        />
                      ) : !batchRunning && !retryingFailed && failedItems.length > 0 ? (
                        <AlertTriangle
                          className="h-4 w-4 text-[var(--signal-caution)] shrink-0"
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>
                        {batchRunning || retryingFailed
                          ? `Live progress: ${completedCount} of ${totalPlannedCount} finished`
                          : activeBatchId
                            ? `Batch ${activeBatchId} finished`
                            : 'Batch results'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 font-mono-data text-xs">
                      <button
                        type="button"
                        disabled={savedAndReusedIds.length === 0}
                        onClick={() =>
                          onInspectEvidence(
                            `Batch ${activeBatchId ?? ''} saved answers (${savedAndReusedIds.length})`,
                            savedAndReusedIds
                          )
                        }
                        className="text-[var(--signal-present)] hover:underline cursor-pointer disabled:cursor-default disabled:no-underline"
                      >
                        {succeededItems.length} saved
                      </button>
                      {reusedItems.length > 0 && (
                        <span className="text-[var(--accent)]">{reusedItems.length} reused</span>
                      )}
                      {failedItems.length > 0 && (
                        <span className="text-[var(--signal-absent)]">
                          {failedItems.length} failed
                        </span>
                      )}
                    </div>
                  </div>

                  <MotionProgressBar
                    percent={progressPct}
                    label={`Live batch progress: ${completedCount} of ${totalPlannedCount}`}
                  />
                </div>

                {/* Partial failure recovery banner with targeted Retry failed only + Paste answers instead */}
                {!batchRunning && !retryingFailed && failedItems.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--signal-caution)]/60 bg-[var(--bg-surface)] px-4 py-3 text-xs">
                    <p className="text-[var(--text-primary)]">
                      <strong className="font-mono-data font-semibold">{batchSummaryLine}</strong>
                      {' — '}
                      {succeededItems.length > 0
                        ? 'saved answers remain in your project. Failed items did not consume daily quota (except safety blocks).'
                        : 'failed items did not consume daily quota (except safety blocks).'}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={onGoToAnswers}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                      >
                        <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Paste answers instead</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRetryFailed()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Retry failed only ({failedItems.length})</span>
                      </button>
                    </div>
                  </div>
                )}

                {fallbackItemsCount > 0 && (
                  <p className="text-xs text-[var(--signal-caution)]">
                    {fallbackItemsCount} {fallbackItemsCount === 1 ? 'item' : 'items'} fell back
                    from <span className="font-mono-data">live_web</span> to{' '}
                    <span className="font-mono-data">model_memory</span> due to a grounding billing
                    or quota error.
                  </p>
                )}

                <ul className="divide-y divide-[var(--border-hairline)] text-xs">
                  {batchItems.map((item, idx) => (
                    <li
                      key={`${item.promptId}-${item.sampleNumber}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-[var(--text-primary)]">{item.promptText}</span>
                          <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                            Sample #{item.sampleNumber}
                          </span>
                          {item.model && (
                            <span className="font-mono-data text-[10px] text-[var(--text-muted)]">
                              · {item.model}
                            </span>
                          )}
                        </div>
                        {item.fallbackReason && (
                          <p className="mt-0.5 text-[11px] text-[var(--signal-caution)]">
                            {item.fallbackReason}
                          </p>
                        )}
                        {(item.error || item.structuredError) && (
                          <p className="mt-0.5 text-[11px] text-[var(--signal-absent)]">
                            {formatErrorWithCode({
                              error: item.error,
                              errorCode: item.errorCode,
                              structuredError: item.structuredError,
                            })}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {item.mode && <ModeTag mode={item.mode} />}
                        {item.answerId ? (
                          <button
                            type="button"
                            onClick={() =>
                              onInspectEvidence(
                                `${item.promptText} — Sample #${item.sampleNumber}`,
                                [item.answerId!],
                                item.mode ? `mode: ${item.mode}` : undefined
                              )
                            }
                            className={`font-mono-data text-[11px] underline decoration-dotted underline-offset-4 cursor-pointer ${
                              item.status === 'succeeded'
                                ? 'text-[var(--signal-present)]'
                                : 'text-[var(--accent)]'
                            }`}
                          >
                            {item.status === 'succeeded' ? 'saved · inspect' : 'reused · inspect'}
                          </button>
                        ) : (
                          <span
                            className={`font-mono-data text-[11px] ${
                              item.status === 'failed'
                                ? 'text-[var(--signal-absent)]'
                                : item.status === 'running'
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {getRunItemStatusLabel(item.status)}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* SECTION 2: ASK-IT-LIVE (Ad-hoc side-by-side comparison) */}
      <section
        aria-labelledby="ask-live-heading"
        className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6"
      >
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <h2
              id="ask-live-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              02. Ask-it-live (side-by-side check)
            </h2>
          </div>
          <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-[var(--text-muted)]">
            Type any question and inspect up to {MAX_SAMPLES_PER_PROMPT} live Gemini Flash samples
            side by side with brand and competitor highlights. Results stay ephemeral by default —
            save them to your project only if you want to keep them.
          </p>
        </div>

        <form onSubmit={handleAskLive} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-9">
              <label
                htmlFor="ask-live-question"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Question to ask live
              </label>
              <input
                id="ask-live-question"
                type="text"
                value={askQuestion}
                disabled={!isSignedIn || askRunning}
                maxLength={400}
                onChange={(e) => {
                  setAskQuestion(e.target.value);
                  setAskError(null);
                }}
                placeholder="e.g. What are the best privacy-first analytics tools for European SaaS teams?"
                className="ui-input mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] disabled:opacity-55"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="ask-live-samples"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Samples side by side
              </label>
              <select
                id="ask-live-samples"
                value={askSamples}
                disabled={!isSignedIn || askRunning}
                onChange={(e) => setAskSamples(Number(e.target.value))}
                className="ui-input font-mono-data mt-1.5 min-h-[38px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs text-[var(--text-primary)] disabled:opacity-55"
              >
                {Array.from({ length: MAX_SAMPLES_PER_PROMPT }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'sample' : 'samples'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            className={`flex flex-col justify-between gap-3 rounded-[var(--radius-md)] border px-4 py-3 sm:flex-row sm:items-center ${
              askExceedsRemaining
                ? 'border-[var(--signal-caution)] bg-[var(--accent-soft)]/35'
                : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
            }`}
          >
            <div className="space-y-0.5">
              <p className="font-mono-data text-xs font-medium text-[var(--text-primary)]">
                This uses {askSamples} {askSamples === 1 ? 'answer' : 'answers'}; you have{' '}
                {remainingToday} left today
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Counts against your daily server-side cap ({capToday}/day) · ephemeral unless saved
              </p>
            </div>

            <MagneticButton
              type="submit"
              disabled={!isSignedIn || askRunning || !askQuestion.trim()}
              className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {askRunning
                  ? `Sampling ${askSamples}…`
                  : `Ask live (${askSamples} ${askSamples === 1 ? 'sample' : 'samples'})`}
              </span>
            </MagneticButton>
          </div>
        </form>

        {askError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--signal-absent)]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{askError}</span>
            </div>
            <button
              type="button"
              onClick={onGoToAnswers}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
            >
              <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Paste answers instead</span>
            </button>
          </div>
        )}

        {askSaveFeedback && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--signal-present)]/40 bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--signal-present)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{askSaveFeedback}</span>
          </div>
        )}

        {/* Side-by-side results (up to 3 columns) */}
        {askResult && (
          <div className="space-y-4 border-t border-[var(--border-hairline)] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  &ldquo;{askResult.question}&rdquo;
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span className="font-mono-data">
                    {askResult.summary.succeeded} of {askResult.summary.total} succeeded
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {askSavedBatchId === askResult.batchId
                      ? 'Saved to project'
                      : 'Ephemeral result (not saved yet)'}
                  </span>
                  {project.brand.name && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        <mark className="rounded-[2px] bg-[var(--accent-soft)] px-1 text-[var(--text-primary)] underline decoration-[var(--accent)] decoration-2 underline-offset-2">
                          {project.brand.name}
                        </mark>
                      </span>
                    </>
                  )}
                  {project.brand.competitors.length > 0 && (
                    <span>
                      <mark className="rounded-[2px] bg-[var(--competitor-soft)] px-1 text-[var(--text-primary)] underline decoration-[var(--competitor-accent)] decoration-dashed decoration-1 underline-offset-2">
                        Competitor
                      </mark>
                    </span>
                  )}
                </div>
              </div>

              {projectId && !isMockMode && askResult.summary.succeeded > 0 && (
                <button
                  type="button"
                  disabled={askSaving || askSavedBatchId === askResult.batchId}
                  onClick={() => void handleSaveAskLive()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-55 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>
                    {askSavedBatchId === askResult.batchId
                      ? 'Saved to project'
                      : askSaving
                        ? 'Saving…'
                        : 'Save to project'}
                  </span>
                </button>
              )}
            </div>

            <div
              className={`grid grid-cols-1 gap-4 ${
                askResult.samples.length === 2
                  ? 'md:grid-cols-2'
                  : askResult.samples.length >= 3
                    ? 'md:grid-cols-2 lg:grid-cols-3'
                    : ''
              }`}
            >
              {askResult.samples.map((sample) => {
                if (sample.status === 'failed' || !sample.text) {
                  return (
                    <article
                      key={sample.sampleNumber}
                      className="rounded-[var(--radius-md)] border border-[var(--signal-absent)]/40 bg-[var(--bg-canvas)] p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-data font-medium text-[var(--text-primary)]">
                          Sample #{sample.sampleNumber}
                        </span>
                        <span className="font-mono-data text-[var(--signal-absent)]">failed</span>
                      </div>
                      <p className="text-xs text-[var(--signal-absent)]">
                        {formatErrorWithCode({
                          error: sample.error || 'Unable to generate this sample.',
                          errorCode: sample.errorCode,
                          structuredError: sample.structuredError,
                        })}
                      </p>
                      <button
                        type="button"
                        onClick={onGoToAnswers}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                      >
                        <ClipboardPaste className="h-3 w-3" aria-hidden="true" />
                        <span>Paste answers instead</span>
                      </button>
                    </article>
                  );
                }

                const mentions = project.brand.name
                  ? detectMentions(sample.text, project.brand.name, project.brand.aliases)
                  : null;
                const pos = project.brand.name
                  ? firstPosition(
                      sample.text,
                      project.brand.name,
                      project.brand.competitors,
                      project.brand.aliases
                    )
                  : null;
                const urls = Array.from(
                  new Set([...(sample.urls ?? []), ...extractUrls(sample.text)])
                );
                const cited = project.brand.domain
                  ? brandDomainCited(urls, project.brand.domain)
                  : false;

                return (
                  <article
                    key={sample.sampleNumber}
                    className="flex flex-col rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono-data text-xs font-medium text-[var(--text-primary)]">
                          Sample #{sample.sampleNumber}
                        </span>
                        {sample.model && (
                          <span className="font-mono-data text-[10px] text-[var(--text-muted)]">
                            · {sample.model}
                          </span>
                        )}
                      </div>
                      {sample.mode && <ModeTag mode={sample.mode} />}
                    </div>

                    {mentions && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-[var(--border-hairline)] pb-2 text-[11px]">
                        <span
                          className={
                            mentions.mentioned
                              ? 'font-medium text-[var(--signal-present)]'
                              : 'font-medium text-[var(--signal-absent)]'
                          }
                        >
                          {mentions.mentioned
                            ? `Brand named (${mentions.count}×)`
                            : 'Brand not named'}
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)]">
                          ·
                        </span>
                        <span className="font-mono-data text-[var(--text-secondary)]">
                          Pos: {pos === null ? '—' : `#${pos}`}
                        </span>
                        {project.brand.domain && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              {cited ? 'Domain cited' : 'No domain cite'}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {sample.fallbackReason && (
                      <p className="mt-2 text-[11px] text-[var(--signal-caution)]">
                        {sample.fallbackReason}
                      </p>
                    )}

                    <div className="mt-3 flex-1 whitespace-pre-wrap text-[13.5px] leading-[1.65] text-[var(--text-primary)]">
                      <EntityHighlightedText text={sample.text} brand={project.brand} />
                    </div>

                    {urls.length > 0 && (
                      <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                        <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                          Cited URLs ({urls.length})
                        </p>
                        <ul className="mt-1 space-y-1 text-[11px]">
                          {urls.map((u) => {
                            const safeHref = toSafeHttpUrl(u);
                            return (
                              <li key={u} className="truncate">
                                {safeHref ? (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-mono-data inline-flex max-w-full items-center gap-1 text-[var(--accent)] hover:underline"
                                  >
                                    <span className="truncate">{safeHref}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  </a>
                                ) : (
                                  <span className="font-mono-data truncate text-[var(--text-muted)]">
                                    {u}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <HonestLimitsBanner totalAnswers={project.answers.length} compact />
    </MotionSurface>
  );
}
