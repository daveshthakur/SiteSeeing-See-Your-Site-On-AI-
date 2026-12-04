import { useEffect, useRef, type ReactNode } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { ASSISTANT_LABELS } from '../../config/models.ts';
import type { AnswerAnalysis, RawAnswer, TextMatchSnippet } from '../../analysis/types.ts';
import { toSafeHttpUrl } from '../../analysis/urlSafety.ts';
import { ModeTag } from './ModeTag.tsx';

interface EvidenceDrawerProps {
  open: boolean;
  title: string;
  answers: RawAnswer[];
  analyses: Record<string, AnswerAnalysis>;
  onClose: () => void;
}

/**
 * Safely renders answer text with React nodes highlighting brand match spans.
 * Never uses dangerouslySetInnerHTML.
 */
function renderHighlightedText(text: string, snippets: TextMatchSnippet[]): ReactNode {
  if (!snippets.length) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;

  for (let i = 0; i < snippets.length; i++) {
    const s = snippets[i];
    if (s.startIndex > cursor) {
      parts.push(text.slice(cursor, s.startIndex));
    }
    parts.push(
      <mark
        key={`${s.startIndex}-${s.endIndex}-${i}`}
        className="rounded-[2px] bg-[var(--accent-soft)] px-0.5 text-[var(--text-primary)] underline decoration-[var(--accent)] decoration-1 underline-offset-2"
      >
        {text.slice(s.startIndex, s.endIndex)}
      </mark>
    );
    cursor = s.endIndex;
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export function EvidenceDrawer({
  open,
  title,
  answers,
  analyses,
  onClose,
}: EvidenceDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="evidence-drawer-title"
        className="flex h-full w-full max-w-[660px] flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-5">
          <div className="min-w-0">
            <h2
              id="evidence-drawer-title"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              {title}
            </h2>
            <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
              Showing {answers.length} raw {answers.length === 1 ? 'answer' : 'answers'}
            </p>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close evidence inspector"
            className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          {answers.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">
              No raw answers match this selection.
            </p>
          ) : (
            <div className="space-y-6">
              {answers.map((answer) => {
                const analysis = analyses[answer.id];
                const competitorNames = analysis ? Object.keys(analysis.competitorMentions) : [];

                return (
                  <article
                    key={answer.id}
                    className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {answer.promptText}
                      </p>
                      <span className="font-mono-data text-xs text-[var(--text-muted)]">
                        Sample #{answer.sampleIndex}
                      </span>
                    </div>

                    {/* Provenance metadata — strictly unboxed with typographic separators */}
                    <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                      <ModeTag mode={answer.mode} showPrefix />
                      <span aria-hidden="true">·</span>
                      <span>{ASSISTANT_LABELS[answer.assistant]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-data">{answer.modelId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-data">
                        {new Date(answer.capturedAt).toLocaleString()}
                      </span>
                      {answer.fromCache && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-data text-[var(--text-secondary)]">
                            24h cache
                          </span>
                        </>
                      )}
                    </div>

                    {answer.caveat && (
                      <p className="mt-2 text-xs italic text-[var(--text-secondary)]">
                        Note: {answer.caveat}
                      </p>
                    )}

                    {/* Analysis verdict strip */}
                    {analysis && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-[var(--border-hairline)] py-2 text-xs">
                        <span
                          className={
                            analysis.brandMentioned
                              ? 'font-medium text-[var(--signal-present)]'
                              : 'font-medium text-[var(--signal-absent)]'
                          }
                        >
                          {analysis.brandMentioned
                            ? `Brand mentioned (${analysis.brandSnippets.length}× · ${analysis.mentionPosition.replace('_', ' ')})`
                            : 'Brand not mentioned'}
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)]">
                          ·
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          {analysis.ownDomainCited ? 'Own domain cited' : 'Own domain not cited'}
                        </span>
                        {competitorNames.length > 0 && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              Competitors: {competitorNames.join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Unedited raw answer text */}
                    <div className="mt-4 max-w-[68ch] whitespace-pre-wrap text-[14.5px] leading-[1.7] text-[var(--text-primary)]">
                      {analysis
                        ? renderHighlightedText(answer.text, analysis.brandSnippets)
                        : answer.text}
                    </div>

                    {/* Key facts breakdown if configured */}
                    {analysis && analysis.matchedKeyFacts.length > 0 && (
                      <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                        <p className="text-xs font-medium text-[var(--text-secondary)]">
                          Configured key facts
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs">
                          {analysis.matchedKeyFacts.map((kf) => (
                            <li key={kf.fact} className="flex items-start gap-2">
                              <span
                                className={`font-mono-data shrink-0 ${
                                  kf.matched
                                    ? 'text-[var(--signal-present)]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {kf.matched ? 'Matched' : 'Absent '}
                              </span>
                              <span className="text-[var(--text-secondary)]">{kf.fact}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Citations */}
                    {answer.citations.length > 0 && (
                      <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                        <p className="text-xs font-medium text-[var(--text-secondary)]">
                          Cited URLs ({answer.citations.length})
                        </p>
                        <ul className="mt-1.5 space-y-1.5 text-xs">
                          {answer.citations.map((c) => {
                            const safeHref = toSafeHttpUrl(c.url);
                            return (
                              <li key={c.url} className="flex items-center justify-between gap-2">
                                {safeHref ? (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-w-0 items-center gap-1.5 text-[var(--accent)] hover:underline"
                                  >
                                    <span className="truncate">{c.title || safeHref}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  </a>
                                ) : (
                                  <span className="truncate text-[var(--text-muted)]">
                                    {c.title || c.url}
                                  </span>
                                )}
                                <span className="font-mono-data shrink-0 text-[11px] text-[var(--text-muted)]">
                                  {c.sourceType}
                                  {c.isBrandDomain ? ' · own domain' : ''}
                                </span>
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
          )}
        </div>
      </div>
    </div>
  );
}
