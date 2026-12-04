import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Play, Trash2, X } from 'lucide-react';
import { PASTED_ENGINE_LABELS } from '../../config/models.ts';
import type {
  PastedAnswerRecord,
  PastedEngineLabel,
  SightlineProject,
} from '../../analysis/types.ts';
import { HonestLimitsBanner } from '../components/HonestLimitsBanner.tsx';
import { ModeTag } from '../components/ModeTag.tsx';
import {
  EmptyStateIllustration,
  MagneticButton,
  MotionDrawerPanel,
} from '../components/MotionPrimitives.tsx';

interface AnswersViewProps {
  project: SightlineProject;
  onAddAnswer: (input: {
    promptId: string;
    engineLabel: PastedEngineLabel;
    text: string;
    note?: string;
  }) => void | Promise<void>;
  onDeleteAnswer: (answerId: string) => void | Promise<void>;
  onGoToSetup: () => void;
  onGoToRun: () => void;
}

export function AnswersView({
  project,
  onAddAnswer,
  onDeleteAnswer,
  onGoToSetup,
  onGoToRun,
}: AnswersViewProps) {
  const [promptId, setPromptId] = useState<string>(project.prompts[0]?.id ?? '');
  const [engineLabel, setEngineLabel] = useState<PastedEngineLabel>('ChatGPT');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);

  const [filterEngine, setFilterEngine] = useState<'all' | PastedEngineLabel>('all');
  const [inspectedAnswer, setInspectedAnswer] = useState<PastedAnswerRecord | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!project.prompts.some((p) => p.id === promptId)) {
      setPromptId(project.prompts[0]?.id ?? '');
    }
  }, [project.prompts, promptId]);

  useEffect(() => {
    if (!inspectedAnswer) return;
    drawerCloseRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectedAnswer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedAnswer]);

  const nextSampleNumber = useMemo(() => {
    if (!promptId) return 1;
    const maxSample = project.answers
      .filter((a) => a.promptId === promptId && a.engineLabel === engineLabel)
      .reduce((max, a) => Math.max(max, a.sampleNumber), 0);
    return maxSample + 1;
  }, [project.answers, promptId, engineLabel]);

  const filteredAnswers = useMemo(() => {
    if (filterEngine === 'all') return project.answers;
    return project.answers.filter((a) => a.engineLabel === filterEngine);
  }, [project.answers, filterEngine]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSavedFeedback(null);

    if (!promptId) {
      setFormError('Select a target prompt.');
      return;
    }
    if (!text.trim()) {
      setFormError('Paste the assistant answer before saving.');
      return;
    }

    try {
      await onAddAnswer({
        promptId,
        engineLabel,
        text: text.trim(),
        note: note.trim() || undefined,
      });
      setText('');
      setNote('');
      setSavedFeedback(`Saved ${engineLabel} sample #${nextSampleNumber} (mode: pasted).`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save answer.');
    }
  };

  if (!project.brand.name || project.prompts.length === 0) {
    return (
      <div className="space-y-8">
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <EmptyStateIllustration variant="answers" allowFloat />
            <div>
              <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
                Add pasted answers
              </h1>
              <p className="mt-2 max-w-[64ch] text-sm text-[var(--text-secondary)]">
                Complete your brand setup and add at least one target prompt first, or import an
                existing SiteSeeing project JSON from the bar above.
              </p>
              <div className="mt-6">
                <MagneticButton
                  type="button"
                  onClick={onGoToSetup}
                  className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  Go to Setup
                </MagneticButton>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <div className="border-b border-[var(--border-hairline)] pb-6">
        <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
          Collect AI answers
        </h1>
        <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
          Run server-side Gemini Flash checks or paste real answers from any AI chat interface.
          Every saved answer carries its exact mode tag (<ModeTag mode="live_web" />,{' '}
          <ModeTag mode="model_memory" />, or <ModeTag mode="pasted" />).
        </p>
      </div>

      {/* Quick link to dedicated Run tab for server-side Gemini checks & Ask-it-live */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 text-xs">
        <p className="max-w-[66ch] text-[var(--text-secondary)]">
          <strong className="font-semibold text-[var(--text-primary)]">
            Need live server-side Gemini Flash runs or Ask-it-live?
          </strong>{' '}
          Use the dedicated <span className="font-medium text-[var(--text-primary)]">Run</span>{' '}
          tab for pre-run quota estimates, live streaming progress, retry on partial failures, and
          side-by-side ad-hoc checks. Paste real consumer chat answers below to power Reality Check.
        </p>
        <button
          type="button"
          onClick={onGoToRun}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap shrink-0"
        >
          <Play className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Open Run tab</span>
        </button>
      </div>

      {/* Add Pasted Answer Form */}
      <section
        aria-labelledby="add-answer-heading"
        className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="add-answer-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            New pasted answer
          </h2>
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <ModeTag mode="pasted" showPrefix />
            <span aria-hidden="true">·</span>
            <span className="font-mono-data">Next sample: #{nextSampleNumber}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-7">
              <label
                htmlFor="answer-prompt-select"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Target prompt
              </label>
              <select
                id="answer-prompt-select"
                value={promptId}
                onChange={(e) => setPromptId(e.target.value)}
                className="ui-input mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                {project.prompts.map((p, idx) => (
                  <option key={p.id} value={p.id}>
                    {String(idx + 1).padStart(2, '0')}. {p.text}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-5">
              <label
                htmlFor="answer-engine-select"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Engine label
              </label>
              <select
                id="answer-engine-select"
                value={engineLabel}
                onChange={(e) => setEngineLabel(e.target.value as PastedEngineLabel)}
                className="ui-input mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                {PASTED_ENGINE_LABELS.map((engine) => (
                  <option key={engine} value={engine}>
                    {engine}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="answer-note"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Optional context note
            </label>
            <input
              id="answer-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={240}
              placeholder="e.g. Logged-out incognito, web search enabled"
              className="ui-input mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label
              htmlFor="answer-text"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Pasted answer text
            </label>
            <textarea
              id="answer-text"
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste the exact unedited answer here, including any URLs or citations..."
              className="ui-input mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed text-[var(--text-primary)]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              {formError && (
                <p role="alert" className="text-xs text-[var(--signal-absent)]">
                  {formError}
                </p>
              )}
              {savedFeedback && (
                <p role="status" className="text-xs text-[var(--signal-present)]">
                  {savedFeedback}
                </p>
              )}
            </div>

            <MagneticButton
              type="submit"
              className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              Save pasted answer
            </MagneticButton>
          </div>
        </form>
      </section>

      {/* Saved Answers Table */}
      <section aria-labelledby="saved-answers-heading" className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2
              id="saved-answers-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              Saved answers
            </h2>
            <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
              Showing {filteredAnswers.length} of {project.answers.length} saved{' '}
              {project.answers.length === 1 ? 'answer' : 'answers'}
            </p>
          </div>

          {project.answers.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="filter-engine" className="text-xs text-[var(--text-muted)]">
                Filter engine
              </label>
              <select
                id="filter-engine"
                value={filterEngine}
                onChange={(e) =>
                  setFilterEngine(e.target.value as 'all' | PastedEngineLabel)
                }
                className="min-h-[34px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
              >
                <option value="all">All engines ({project.answers.length})</option>
                {PASTED_ENGINE_LABELS.map((engine) => {
                  const count = project.answers.filter((a) => a.engineLabel === engine).length;
                  return (
                    <option key={engine} value={engine}>
                      {engine} ({count})
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </div>

        {project.answers.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-sm text-[var(--text-secondary)]">
            No pasted answers saved yet. Use the form above to record your first answer.
          </div>
        ) : filteredAnswers.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-secondary)]">
            No saved answers match the selected engine filter.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
                  <th className="px-4 py-3 font-medium">Prompt</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Engine</th>
                  <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Sample</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Mode</th>
                  <th className="px-4 py-3 font-medium">Answer preview</th>
                  <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredAnswers.map((item) => (
                  <tr
                    key={item.id}
                    className="align-top transition-colors duration-150 hover:bg-[var(--bg-subtle)]/50"
                  >
                    <td className="max-w-[260px] px-4 py-3.5">
                      <p className="font-medium text-[var(--text-primary)]">{item.promptText}</p>
                      <p className="font-mono-data mt-1 text-[11px] text-[var(--text-muted)]">
                        {new Date(item.capturedAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-xs font-medium text-[var(--text-primary)]">
                      {item.engineLabel}
                    </td>
                    <td className="font-mono-data px-4 py-3.5 text-right whitespace-nowrap text-xs text-[var(--text-secondary)]">
                      #{item.sampleNumber}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <ModeTag mode={item.mode} />
                    </td>
                    <td className="max-w-[320px] px-4 py-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                      <p className="line-clamp-2">{item.text}</p>
                      {item.note && (
                        <p className="mt-1 italic text-[var(--text-muted)]">Note: {item.note}</p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setInspectedAnswer(item)}
                          aria-label={`View full answer for ${item.promptText}`}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAnswer(item.id)}
                          aria-label={`Delete saved answer from ${item.engineLabel}`}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--signal-absent)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <HonestLimitsBanner totalAnswers={project.answers.length} compact />

      {/* Raw answer inspection drawer */}
      {inspectedAnswer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectedAnswer(null);
          }}
        >
          <MotionDrawerPanel
            ariaLabelledBy="raw-answer-drawer-title"
            className="flex h-full w-full max-w-[600px] flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-5">
              <div>
                <h2
                  id="raw-answer-drawer-title"
                  className="font-display text-xl font-medium text-[var(--text-primary)]"
                >
                  Raw saved answer
                </h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>{inspectedAnswer.engineLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-data">Sample #{inspectedAnswer.sampleNumber}</span>
                  <span aria-hidden="true">·</span>
                  <ModeTag mode={inspectedAnswer.mode} showPrefix />
                  {inspectedAnswer.batchId && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-data">{inspectedAnswer.batchId}</span>
                    </>
                  )}
                </div>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setInspectedAnswer(null)}
                aria-label="Close raw answer viewer"
                className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-4">
              <div>
                <p className="text-xs text-[var(--text-muted)]">Prompt</p>
                <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                  {inspectedAnswer.promptText}
                </p>
              </div>
              {inspectedAnswer.note && (
                <div>
                  <p className="text-xs text-[var(--text-muted)]">Context note</p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {inspectedAnswer.note}
                  </p>
                </div>
              )}
              <div className="border-t border-[var(--border-hairline)] pt-4">
                <p className="font-mono-data mb-2 text-[11px] text-[var(--text-muted)]">
                  Captured {new Date(inspectedAnswer.capturedAt).toLocaleString()}
                </p>
                <div className="max-w-[68ch] whitespace-pre-wrap text-[14.5px] leading-[1.7] text-[var(--text-primary)]">
                  {inspectedAnswer.text}
                </div>
              </div>
            </div>
          </MotionDrawerPanel>
        </div>
      )}
    </div>
  );
}
