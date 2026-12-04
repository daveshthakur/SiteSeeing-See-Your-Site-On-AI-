import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { AuditRun, DailyBudgetState, PromptItem } from '../../analysis/types.ts';
import { api, type LimitsConfig, type PreflightPayload } from '../api/client.ts';
import { ModeTag } from './ModeTag.tsx';

interface RunModalProps {
  open: boolean;
  prompts: PromptItem[];
  limits: LimitsConfig;
  budget: DailyBudgetState;
  defaultLabel?: string;
  initialPromptIds?: string[];
  onClose: () => void;
  onCreated: (run: AuditRun, budget: DailyBudgetState) => void;
}

export function RunModal({
  open,
  prompts,
  limits,
  budget,
  defaultLabel,
  initialPromptIds,
  onClose,
  onCreated,
}: RunModalProps) {
  const [label, setLabel] = useState(
    defaultLabel ?? `Visibility Check — ${new Date().toISOString().slice(0, 10)}`
  );
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>(
    initialPromptIds?.length ? initialPromptIds : prompts.map((p) => p.id)
  );
  const [samplesPerPrompt, setSamplesPerPrompt] = useState<number>(1);
  const [useGrounding, setUseGrounding] = useState<boolean>(limits.USE_GROUNDING);
  const [manualOnly, setManualOnly] = useState<boolean>(false);
  const [preflight, setPreflight] = useState<PreflightPayload | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLabel(defaultLabel ?? `Visibility Check — ${new Date().toISOString().slice(0, 10)}`);
    setSelectedPromptIds(
      initialPromptIds?.length
        ? initialPromptIds
        : prompts.slice(0, limits.MAX_PROMPTS_PER_RUN).map((p) => p.id)
    );
    setSamplesPerPrompt(1);
    setUseGrounding(limits.USE_GROUNDING);
    setManualOnly(false);
    setSubmitError(null);
  }, [open, defaultLabel, initialPromptIds, prompts, limits.MAX_PROMPTS_PER_RUN, limits.USE_GROUNDING]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  useEffect(() => {
    if (!open || selectedPromptIds.length === 0) {
      setPreflight(null);
      return;
    }
    let cancelled = false;
    setPreflightError(null);
    api
      .preflightRun({
        samplesPerPrompt,
        useGrounding,
        manualOnly,
        promptIds: selectedPromptIds,
      })
      .then((res) => {
        if (!cancelled) setPreflight(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreflight(null);
          setPreflightError(err instanceof Error ? err.message : 'Unable to estimate run cost.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedPromptIds, samplesPerPrompt, useGrounding, manualOnly]);

  if (!open) return null;

  const togglePrompt = (id: string) => {
    setSelectedPromptIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id].slice(0, limits.MAX_PROMPTS_PER_RUN)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPromptIds.length === 0) {
      setSubmitError('Select at least one prompt.');
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await api.createRun({
        label: label.trim() || `Visibility Check — ${new Date().toISOString().slice(0, 10)}`,
        samplesPerPrompt,
        useGrounding,
        manualOnly,
        promptIds: selectedPromptIds,
      });
      onCreated(result.run, result.budget);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to execute run.');
    } finally {
      setSubmitting(false);
    }
  };

  const blockedByCap = !manualOnly && preflight !== null && !preflight.withinDailyCap;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-modal-title"
        className="max-h-[90vh] w-full max-w-[600px] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <h2 id="run-modal-title" className="font-display text-xl font-medium text-[var(--text-primary)]">
              Start visibility run
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Every answer is stored verbatim with its mode tag and counts toward verifiable metrics.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div>
            <label htmlFor="run-label" className="block text-xs font-medium text-[var(--text-secondary)]">
              Run label
            </label>
            <input
              id="run-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={100}
              className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              placeholder="e.g. Q4 baseline check"
            />
          </div>

          {/* Collection source selector */}
          <fieldset>
            <legend className="text-xs font-medium text-[var(--text-secondary)]">Answer collection</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setManualOnly(false)}
                className={`rounded-[var(--radius-md)] border px-3.5 py-3 text-left cursor-pointer transition-colors duration-150 ${
                  !manualOnly
                    ? 'border-[var(--accent)] bg-[var(--bg-subtle)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">Gemini server API</span>
                  <ModeTag mode={useGrounding ? 'live_web' : 'model_memory'} />
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Runs server-side with 24h caching and daily cap protection.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setManualOnly(true)}
                className={`rounded-[var(--radius-md)] border px-3.5 py-3 text-left cursor-pointer transition-colors duration-150 ${
                  manualOnly
                    ? 'border-[var(--accent)] bg-[var(--bg-subtle)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">Manual paste only</span>
                  <ModeTag mode="pasted" />
                </div>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Zero API calls. Paste real transcripts from ChatGPT, Claude, or Perplexity.
                </p>
              </button>
            </div>
          </fieldset>

          {!manualOnly && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Samples per prompt (max {limits.MAX_SAMPLES_PER_PROMPT})
                </label>
                <div className="mt-1.5 flex items-center gap-1 rounded-[var(--radius-md)] bg-[var(--bg-subtle)] p-1">
                  {Array.from({ length: limits.MAX_SAMPLES_PER_PROMPT }, (_, i) => i + 1).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSamplesPerPrompt(n)}
                      className={`font-mono-data min-h-[34px] flex-1 rounded-[var(--radius-sm)] text-xs font-medium cursor-pointer transition-colors duration-150 ${
                        samplesPerPrompt === n
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {n}×
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-[var(--text-secondary)]">
                  Web search grounding
                </span>
                <label className="mt-2 flex min-h-[36px] items-center gap-2.5 cursor-pointer text-xs text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={useGrounding}
                    onChange={(e) => setUseGrounding(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>
                    Enable Google Search (<ModeTag mode={useGrounding ? 'live_web' : 'model_memory'} />)
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Prompt selection */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Prompts in this run ({selectedPromptIds.length} of {prompts.length})
              </span>
              <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                Cap: {limits.MAX_PROMPTS_PER_RUN} prompts/run
              </span>
            </div>
            <div className="mt-2 space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
              {prompts.map((p) => {
                const checked = selectedPromptIds.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className="flex items-start gap-2.5 py-1 text-sm text-[var(--text-primary)] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePrompt(p.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <span className="min-w-0 flex-1 leading-snug">{p.text}</span>
                    <span className="font-mono-data shrink-0 text-[11px] text-[var(--text-muted)]">
                      {p.intent}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Pre-flight cost & cap transparency */}
          {preflight && !manualOnly && (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">Pre-flight cost check</span>
                <span className="font-mono-data text-[var(--text-secondary)]">
                  {preflight.liveCallsNeeded} live · {preflight.cachedHits} from 24h cache
                </span>
              </div>
              <p className="font-mono-data mt-1.5 text-[var(--text-muted)]">
                Daily live budget: {budget.remaining} of {budget.dailyCap} remaining today (UTC)
              </p>
              {blockedByCap && (
                <p className="mt-2 font-medium text-[var(--signal-absent)]">
                  This run needs {preflight.liveCallsNeeded} uncached live calls, but only{' '}
                  {budget.remaining} remain today. Reduce samples/prompts or choose Manual paste only.
                </p>
              )}
              {!preflight.geminiConfigured && preflight.liveCallsNeeded > 0 && (
                <p className="mt-2 font-medium text-[var(--signal-caution)]">
                  The server Gemini connection is not currently configured. Live checks may fail until an administrator sets it up, or switch to Manual paste only.
                </p>
              )}
            </div>
          )}

          {preflightError && <p className="text-xs text-[var(--signal-absent)]">{preflightError}</p>}
          {submitError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--signal-absent)]/40 bg-[var(--bg-canvas)] p-3 text-xs text-[var(--signal-absent)]"
            >
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-[var(--border-hairline)] pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || selectedPromptIds.length === 0 || blockedByCap}
              className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {submitting
                ? 'Running check…'
                : manualOnly
                  ? 'Create manual-paste run'
                  : 'Run visibility check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
