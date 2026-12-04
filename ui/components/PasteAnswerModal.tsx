import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ASSISTANT_LABELS } from '../../config/models.ts';
import type { AssistantSource, AuditRun } from '../../analysis/types.ts';
import { api } from '../api/client.ts';
import { ModeTag } from './ModeTag.tsx';

interface PasteAnswerModalProps {
  open: boolean;
  run: AuditRun | null;
  initialPromptId?: string;
  onClose: () => void;
  onAdded: (updatedRun: AuditRun) => void;
}

const PASTED_ASSISTANTS: Array<Exclude<AssistantSource, 'gemini_api'>> = [
  'chatgpt_pasted',
  'claude_pasted',
  'perplexity_pasted',
  'gemini_web_pasted',
  'other_pasted',
];

export function PasteAnswerModal({
  open,
  run,
  initialPromptId,
  onClose,
  onAdded,
}: PasteAnswerModalProps) {
  const [promptId, setPromptId] = useState(initialPromptId ?? run?.prompts[0]?.id ?? '');
  const [assistant, setAssistant] =
    useState<Exclude<AssistantSource, 'gemini_api'>>('chatgpt_pasted');
  const [text, setText] = useState('');
  const [caveat, setCaveat] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !run) return;
    setPromptId(initialPromptId || run.prompts[0]?.id || '');
    setText('');
    setCaveat('');
    setError(null);
  }, [open, run, initialPromptId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open || !run) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptId || !text.trim()) {
      setError('Choose a prompt and paste the assistant answer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { run: updated } = await api.pasteAnswer(run.id, {
        promptId,
        assistant,
        text: text.trim(),
        caveat: caveat.trim() || undefined,
      });
      onAdded(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save pasted answer.');
    } finally {
      setSubmitting(false);
    }
  };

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
        aria-labelledby="paste-modal-title"
        className="max-h-[90vh] w-full max-w-[600px] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 id="paste-modal-title" className="font-display text-xl font-medium text-[var(--text-primary)]">
                Paste assistant answer
              </h2>
              <ModeTag mode="pasted" />
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Compare consumer chat answers directly alongside API checks. Never counts against daily live cap.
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

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="paste-prompt" className="block text-xs font-medium text-[var(--text-secondary)]">
              Prompt
            </label>
            <select
              id="paste-prompt"
              value={promptId}
              onChange={(e) => setPromptId(e.target.value)}
              className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
            >
              {run.prompts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.text}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="paste-assistant" className="block text-xs font-medium text-[var(--text-secondary)]">
                Assistant source
              </label>
              <select
                id="paste-assistant"
                value={assistant}
                onChange={(e) =>
                  setAssistant(e.target.value as Exclude<AssistantSource, 'gemini_api'>)
                }
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                {PASTED_ASSISTANTS.map((a) => (
                  <option key={a} value={a}>
                    {ASSISTANT_LABELS[a]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="paste-caveat" className="block text-xs font-medium text-[var(--text-secondary)]">
                Context note (optional)
              </label>
              <input
                id="paste-caveat"
                type="text"
                value={caveat}
                onChange={(e) => setCaveat(e.target.value)}
                maxLength={240}
                placeholder="e.g. Logged-out incognito, web search on"
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="paste-text" className="block text-xs font-medium text-[var(--text-secondary)]">
              Unedited assistant answer
            </label>
            <textarea
              id="paste-text"
              rows={8}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste the complete response here, including any links or citations..."
              className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed text-[var(--text-primary)]"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-[var(--signal-absent)]">
              {error}
            </p>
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
              disabled={submitting || !text.trim()}
              className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45"
            >
              {submitting ? 'Saving answer…' : 'Save pasted answer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
