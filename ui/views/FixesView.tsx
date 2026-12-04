import { useState } from 'react';
import { ArrowRight, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatRawCount } from '../../analysis/summarize.ts';
import type { AuditRun, FixAction, FixStatus, PromptItem } from '../../analysis/types.ts';
import { api } from '../api/client.ts';
import { MethodologyNote } from '../components/MethodologyNote.tsx';
import { ModeTag } from '../components/ModeTag.tsx';

interface FixesViewProps {
  fixes: FixAction[];
  runs: AuditRun[];
  prompts: PromptItem[];
  onFixesChanged: (nextFixes: FixAction[]) => void;
  onRunTargetedCheck: (fix: FixAction) => void;
  onInspectEvidence: (run: AuditRun, title: string, answerIds: string[]) => void;
}

const STATUS_OPTIONS: Array<{ value: FixStatus; label: string }> = [
  { value: 'planned', label: 'Planned' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'verified', label: 'Verified' },
];

export function FixesView({
  fixes,
  runs,
  prompts,
  onFixesChanged,
  onRunTargetedCheck,
  onInspectEvidence,
}: FixesViewProps) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [title, setTitle] = useState('');
  const [rationale, setRationale] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Per-fix verification run selectors
  const [verifySelections, setVerifySelections] = useState<
    Record<string, { baselineRunId: string; checkRunId: string }>
  >({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<Record<string, string>>({});

  const promptById = new Map(prompts.map((p) => [p.id, p]));
  const runById = new Map(runs.map((r) => [r.id, r]));

  const handleCreateFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Enter a clear title for the fix.');
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      const { fix } = await api.createFix({
        title: title.trim(),
        rationale: rationale.trim(),
        targetUrl: targetUrl.trim() || undefined,
        baselineRunId: runs[0]?.id,
        targetPromptIds: selectedPromptIds,
      });
      onFixesChanged([fix, ...fixes]);
      setTitle('');
      setRationale('');
      setTargetUrl('');
      setSelectedPromptIds([]);
      setShowNewForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create fix.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (fixId: string, status: FixStatus) => {
    try {
      const { fix: updated } = await api.updateFix(fixId, { status });
      onFixesChanged(fixes.map((f) => (f.id === fixId ? updated : f)));
    } catch {
      // Keep UI consistent if update fails
    }
  };

  const handleDeleteFix = async (fixId: string) => {
    try {
      await api.deleteFix(fixId);
      onFixesChanged(fixes.filter((f) => f.id !== fixId));
    } catch {
      // Ignore delete error
    }
  };

  const getSelectionForFix = (fix: FixAction) => {
    const existing = verifySelections[fix.id];
    if (existing) return existing;
    const defaultBaseline =
      (fix.baselineRunId && runById.has(fix.baselineRunId)
        ? fix.baselineRunId
        : runs[runs.length - 1]?.id) ?? '';
    const defaultCheck = runs.find((r) => r.id !== defaultBaseline)?.id ?? '';
    return { baselineRunId: defaultBaseline, checkRunId: defaultCheck };
  };

  const handleVerify = async (fix: FixAction) => {
    const sel = getSelectionForFix(fix);
    setVerifyingId(fix.id);
    setVerifyError((prev) => ({ ...prev, [fix.id]: '' }));
    try {
      const { fix: updated } = await api.verifyFix(fix.id, sel);
      onFixesChanged(fixes.map((f) => (f.id === fix.id ? updated : f)));
    } catch (err) {
      setVerifyError((prev) => ({
        ...prev,
        [fix.id]: err instanceof Error ? err.message : 'Unable to run verification check.',
      }));
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Fixes &amp; before/after checks
          </h1>
          <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
            Track concrete changes you ship to address visibility gaps, then compare raw counts
            between a baseline run and a follow-up run on the exact target prompts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewForm((v) => !v)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showNewForm ? 'Close form' : 'Add fix'}</span>
        </button>
      </div>

      {showNewForm && (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            New visibility fix
          </h2>
          <form onSubmit={handleCreateFix} className="mt-4 space-y-4">
            <div>
              <label htmlFor="fix-title" className="block text-xs font-medium text-[var(--text-secondary)]">
                Fix title *
              </label>
              <input
                id="fix-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Publish factual comparison page for multi-entity accounting"
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fix-url" className="block text-xs font-medium text-[var(--text-secondary)]">
                  Target page URL (optional)
                </label>
                <input
                  id="fix-url"
                  type="text"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://yourdomain.com/compare"
                  className="font-mono-data mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label htmlFor="fix-rationale" className="block text-xs font-medium text-[var(--text-secondary)]">
                  Rationale / hypothesis
                </label>
                <input
                  id="fix-rationale"
                  type="text"
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                  placeholder="Why this change should clarify entity relevance"
                  className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>
            </div>

            {prompts.length > 0 && (
              <div>
                <span className="block text-xs font-medium text-[var(--text-secondary)]">
                  Target prompts to re-check
                </span>
                <div className="mt-2 space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                  {prompts.map((p) => {
                    const checked = selectedPromptIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex items-start gap-2.5 py-0.5 text-sm text-[var(--text-primary)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedPromptIds((prev) =>
                              prev.includes(p.id)
                                ? prev.filter((id) => id !== p.id)
                                : [...prev, p.id]
                            )
                          }
                          className="mt-1 h-4 w-4 accent-[var(--accent)]"
                        />
                        <span>{p.text}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {formError && (
              <p role="alert" className="text-xs text-[var(--signal-absent)]">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                className="min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || !title.trim()}
                className="min-h-[38px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45"
              >
                {creating ? 'Saving…' : 'Save fix'}
              </button>
            </div>
          </form>
        </section>
      )}

      {fixes.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            No fixes tracked yet
          </h2>
          <p className="mt-2 max-w-[62ch] text-sm text-[var(--text-secondary)]">
            Promote any visibility gap from the Overview tab with one click, or click Add fix above
            to log a content, documentation, or citation improvement and verify its before/after impact.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          {fixes.map((fix) => {
            const sel = getSelectionForFix(fix);
            const targetPromptLabels = fix.targetPromptIds
              .map((id) => promptById.get(id)?.text)
              .filter((t): t is string => Boolean(t));

            return (
              <article
                key={fix.id}
                className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
              >
                <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
                      {fix.title}
                    </h2>
                    {fix.rationale && (
                      <p className="mt-1.5 max-w-[68ch] text-sm text-[var(--text-secondary)]">
                        {fix.rationale}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                      <span className="font-mono-data">
                        Logged {new Date(fix.createdAt).toLocaleDateString()}
                      </span>
                      {fix.shippedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data">
                            Shipped {new Date(fix.shippedAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                      {fix.targetUrl && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data text-[var(--accent)]">
                            {fix.targetUrl}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={`Status for ${fix.title}`}
                      value={fix.status}
                      onChange={(e) => handleStatusChange(fix.id, e.target.value as FixStatus)}
                      className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => handleDeleteFix(fix.id)}
                      aria-label={`Delete fix ${fix.title}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--signal-absent)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {targetPromptLabels.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs font-medium text-[var(--text-muted)]">Target prompts</p>
                    <ul className="mt-1 space-y-1 text-xs text-[var(--text-secondary)]">
                      {targetPromptLabels.map((text) => (
                        <li key={text}>• {text}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Before / After Verification Controls */}
                <div className="mt-5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-sans text-xs font-semibold text-[var(--text-primary)]">
                      Verify whether this fix worked
                    </h3>
                    {prompts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onRunTargetedCheck(fix)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        <span>Run follow-up check on target prompts</span>
                      </button>
                    )}
                  </div>

                  {runs.length < 2 ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      Capture at least two runs (a baseline run and a follow-up check run) to compare
                      before/after raw counts.
                    </p>
                  ) : (
                    <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                      <div className="flex-1">
                        <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                          Baseline run (before)
                        </label>
                        <select
                          value={sel.baselineRunId}
                          onChange={(e) =>
                            setVerifySelections((prev) => ({
                              ...prev,
                              [fix.id]: { ...sel, baselineRunId: e.target.value },
                            }))
                          }
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          {runs.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label} ({r.answers.length} answers)
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex-1">
                        <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                          Follow-up run (after)
                        </label>
                        <select
                          value={sel.checkRunId}
                          onChange={(e) =>
                            setVerifySelections((prev) => ({
                              ...prev,
                              [fix.id]: { ...sel, checkRunId: e.target.value },
                            }))
                          }
                          className="mt-1 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="">Select follow-up run…</option>
                          {runs
                            .filter((r) => r.id !== sel.baselineRunId)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.label} ({r.answers.length} answers)
                              </option>
                            ))}
                        </select>
                      </div>

                      <button
                        type="button"
                        disabled={!sel.baselineRunId || !sel.checkRunId || verifyingId === fix.id}
                        onClick={() => handleVerify(fix)}
                        className="min-h-[34px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap disabled:opacity-45"
                      >
                        {verifyingId === fix.id ? 'Comparing…' : 'Compare runs'}
                      </button>
                    </div>
                  )}

                  {verifyError[fix.id] && (
                    <p role="alert" className="mt-2 text-xs text-[var(--signal-absent)]">
                      {verifyError[fix.id]}
                    </p>
                  )}

                  <MethodologyNote methodologyKey="fix_verification" />
                </div>

                {/* Verification History */}
                {fix.verifications.length > 0 && (
                  <div className="mt-5 space-y-3">
                    <p className="text-xs font-medium text-[var(--text-muted)]">
                      Recorded verification checks ({fix.verifications.length})
                    </p>
                    {fix.verifications
                      .slice()
                      .reverse()
                      .map((v) => {
                        const baseRun = runById.get(v.baselineRunId);
                        const afterRun = runById.get(v.checkRunId);
                        const verdictColor =
                          v.verdictLabel === 'Observed increase'
                            ? 'text-[var(--signal-present)]'
                            : v.verdictLabel === 'Observed decrease'
                              ? 'text-[var(--signal-absent)]'
                              : 'text-[var(--signal-caution)]';

                        return (
                          <div
                            key={v.id}
                            className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className={`text-sm font-semibold ${verdictColor}`}>
                                {v.verdictLabel}
                              </span>
                              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                                {new Date(v.checkedAt).toLocaleString()}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                              <span className="font-mono-data text-[var(--text-secondary)]">
                                Before:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {formatRawCount(v.beforeCount.numerator, v.beforeCount.denominator)}
                                </strong>
                              </span>
                              <ArrowRight
                                className="h-3.5 w-3.5 text-[var(--text-muted)]"
                                aria-hidden="true"
                              />
                              <span className="font-mono-data text-[var(--text-secondary)]">
                                After:{' '}
                                <strong className="text-[var(--text-primary)]">
                                  {formatRawCount(v.afterCount.numerator, v.afterCount.denominator)}
                                </strong>
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                              <span>Before modes:</span>
                              {v.beforeModes.map((m) => (
                                <ModeTag key={`b-${m}`} mode={m} />
                              ))}
                              <span aria-hidden="true">·</span>
                              <span>After modes:</span>
                              {v.afterModes.map((m) => (
                                <ModeTag key={`a-${m}`} mode={m} />
                              ))}
                            </div>

                            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                              {v.honestNote}
                            </p>

                            <div className="mt-3 flex flex-wrap items-center gap-3">
                              {baseRun && v.beforeAnswerIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onInspectEvidence(
                                      baseRun,
                                      `Before evidence — ${baseRun.label}`,
                                      v.beforeAnswerIds
                                    )
                                  }
                                  className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                                >
                                  Inspect before answers ({v.beforeAnswerIds.length})
                                </button>
                              )}
                              {afterRun && v.afterAnswerIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onInspectEvidence(
                                      afterRun,
                                      `After evidence — ${afterRun.label}`,
                                      v.afterAnswerIds
                                    )
                                  }
                                  className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                                >
                                  Inspect after answers ({v.afterAnswerIds.length})
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
