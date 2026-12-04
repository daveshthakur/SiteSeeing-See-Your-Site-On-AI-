import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ExternalLink, X } from 'lucide-react';
import {
  brandDomainCited,
  detectMentions,
  extractUrls,
  firstPosition,
  keyFactsCovered,
} from '../../analysis/engine.ts';
import type { PastedAnswerRecord, SightlineProject } from '../../analysis/types.ts';
import { toSafeHttpUrl } from '../../analysis/urlSafety.ts';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { EntityHighlightedText } from './EntityHighlightedText.tsx';
import { ModeTag } from './ModeTag.tsx';
import { MotionDrawerPanel } from './MotionPrimitives.tsx';

interface ProjectEvidenceDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  answers: PastedAnswerRecord[];
  project: SightlineProject;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ProjectEvidenceDrawer({
  open,
  title,
  subtitle,
  answers,
  project,
  onClose,
}: ProjectEvidenceDrawerProps) {
  const { durationDrawer, easeSettle, isOff } = useMotionPreference();
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelWrapperRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Focus the close button once mounted
    const focusTimer = window.setTimeout(() => {
      closeRef.current?.focus();
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab') {
        const container = panelWrapperRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !container.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="evidence-drawer-backdrop"
          initial={isOff ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: durationDrawer, ease: easeSettle }}
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div ref={panelWrapperRef} className="flex h-full w-full max-w-[660px]">
            <MotionDrawerPanel
              ariaLabelledBy="project-evidence-title"
              className="flex h-full w-full flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-5 sm:px-6">
                <div className="min-w-0">
                  <h2
                    id="project-evidence-title"
                    className="font-display text-xl font-medium text-[var(--text-primary)]"
                  >
                    {title}
                  </h2>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                    <span className="font-mono-data">
                      {answers.length} raw {answers.length === 1 ? 'answer' : 'answers'}
                    </span>
                    {subtitle && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{subtitle}</span>
                      </>
                    )}
                  </div>
                  {/* Highlight legend */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                    <span>
                      <mark className="rounded-[2px] bg-[var(--accent-soft)] px-1 text-[var(--text-primary)] underline decoration-[var(--accent)] decoration-2 underline-offset-2">
                        {project.brand.name || 'Brand'}
                      </mark>{' '}
                      brand match
                    </span>
                    {project.brand.competitors.length > 0 && (
                      <span>
                        <mark className="rounded-[2px] bg-[var(--competitor-soft)] px-1 text-[var(--text-primary)] underline decoration-[var(--competitor-accent)] decoration-dashed decoration-1 underline-offset-2">
                          Competitor
                        </mark>{' '}
                        tracked rival
                      </span>
                    )}
                  </div>
                </div>

                <button
                  ref={closeRef}
                  type="button"
                  onClick={onClose}
                  aria-label="Close Evidence Drawer"
                  className="ui-btn-lift inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-6">
                {answers.length === 0 ? (
                  <p className="text-sm text-[var(--text-muted)]">
                    No raw answers correspond to this selection.
                  </p>
                ) : (
                  <div className="space-y-6">
                    {answers.map((answer) => {
                      const mentions = detectMentions(
                        answer.text,
                        project.brand.name,
                        project.brand.aliases
                      );
                      const pos = firstPosition(
                        answer.text,
                        project.brand.name,
                        project.brand.competitors,
                        project.brand.aliases
                      );
                      const urls = Array.from(
                        new Set([...(answer.urls ?? []), ...extractUrls(answer.text)])
                      );
                      const cited = brandDomainCited(urls, project.brand.domain);
                      const facts = keyFactsCovered(answer.text, project.brand.keyFacts);

                      return (
                        <article
                          key={answer.id}
                          className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                            <p className="text-sm font-semibold text-[var(--text-primary)]">
                              {answer.promptText}
                            </p>
                            <span className="font-mono-data text-xs text-[var(--text-muted)] shrink-0">
                              Sample #{answer.sampleNumber}
                            </span>
                          </div>

                          {/* Provenance line: static mode tag always visible */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                            <ModeTag mode={answer.mode} showPrefix />
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[var(--text-secondary)]">
                              {answer.engineLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-data">
                              {new Date(answer.capturedAt).toLocaleString()}
                            </span>
                          </div>

                          {answer.note && (
                            <p className="mt-1.5 text-xs italic text-[var(--text-muted)]">
                              Note: {answer.note}
                            </p>
                          )}

                          {/* Per-answer Phase 1B signals */}
                          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-[var(--border-hairline)] py-2 text-xs">
                            <span
                              className={
                                mentions.mentioned
                                  ? 'font-medium text-[var(--signal-present)]'
                                  : 'font-medium text-[var(--signal-absent)]'
                              }
                            >
                              {mentions.mentioned
                                ? `Brand mentioned (${mentions.count}×)`
                                : 'Brand not mentioned'}
                            </span>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="font-mono-data text-[var(--text-secondary)]">
                              First position: {pos === null ? '—' : `#${pos}`}
                            </span>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              {cited ? 'Own domain cited' : 'Own domain not cited'}
                            </span>
                          </div>

                          {/* Full raw answer with brand & competitor highlights (single pulse on open) */}
                          <div className="mt-4 max-w-[68ch] whitespace-pre-wrap text-[14.5px] leading-[1.7] text-[var(--text-primary)]">
                            <EntityHighlightedText
                              text={answer.text}
                              brand={project.brand}
                              pulseBrand
                            />
                          </div>

                          {/* Key facts covered in this answer */}
                          {facts.covered.length > 0 && (
                            <div className="mt-4 border-t border-[var(--border-hairline)] pt-3 text-xs">
                              <span className="text-[var(--text-muted)]">Key facts covered: </span>
                              <span className="text-[var(--text-primary)]">
                                {facts.covered.join(' · ')}
                              </span>
                            </div>
                          )}

                          {/* Extracted URLs */}
                          {urls.length > 0 && (
                            <div className="mt-3 border-t border-[var(--border-hairline)] pt-3">
                              <p className="text-xs font-medium text-[var(--text-muted)]">
                                Extracted URLs ({urls.length})
                              </p>
                              <ul className="mt-1.5 space-y-1 text-xs">
                                {urls.map((u) => {
                                  const safeHref = toSafeHttpUrl(u);
                                  return (
                                    <li key={u} className="flex items-center gap-1.5">
                                      {safeHref ? (
                                        <a
                                          href={safeHref}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="font-mono-data inline-flex min-w-0 items-center gap-1 text-[var(--accent)] hover:underline"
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
                )}
              </div>
            </MotionDrawerPanel>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
