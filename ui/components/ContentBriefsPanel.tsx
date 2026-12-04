import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileSearch,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import {
  BRIEF_DISCLAIMER,
  BRIEF_SEARCH_VOLUME_NOTE,
  buildContentBriefCards,
  type ContentBriefCard,
  type ContentBriefGapType,
} from '../../analysis/contentBriefs.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { MotionSurface } from './MotionPrimitives.tsx';
import { useToast } from './ToastProvider.tsx';

interface ContentBriefsPanelProps {
  project: SightlineProject;
  onInspectEvidence: (title: string, answerIds: string[], subtitle?: string) => void;
  onAskAdvisor: (prompt: string) => void;
  onGoToSetup: () => void;
  onGoToAnswers: () => void;
  onLoadMock?: () => void;
}

type GapFilter = 'all' | ContentBriefGapType;

const FILTER_OPTIONS: Array<{ id: GapFilter; label: string }> = [
  { id: 'all', label: 'All briefs' },
  { id: 'competitor_named_brand_absent', label: 'Competitor named' },
  { id: 'key_facts_missing', label: 'Key facts missing' },
  { id: 'inconsistent_mentions', label: 'Inconsistent mentions' },
];

export function ContentBriefsPanel({
  project,
  onInspectEvidence,
  onAskAdvisor,
  onGoToSetup,
  onGoToAnswers,
  onLoadMock,
}: ContentBriefsPanelProps) {
  const { notify } = useToast();
  const [filter, setFilter] = useState<GapFilter>('all');
  const [expandedSchemaIds, setExpandedSchemaIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const briefCards = useMemo(() => buildContentBriefCards(project), [project]);

  const counts = useMemo(() => {
    const map: Record<GapFilter, number> = {
      all: briefCards.length,
      competitor_named_brand_absent: 0,
      key_facts_missing: 0,
      inconsistent_mentions: 0,
    };
    for (const c of briefCards) {
      map[c.gapType] += 1;
    }
    return map;
  }, [briefCards]);

  const visibleCards = useMemo(
    () => (filter === 'all' ? briefCards : briefCards.filter((c) => c.gapType === filter)),
    [briefCards, filter]
  );

  const handleCopySchema = async (card: ContentBriefCard) => {
    try {
      await navigator.clipboard.writeText(card.faqSchemaJsonLd);
      setCopiedId(card.id);
      notify({
        tone: 'success',
        title: 'Copied FAQPage JSON-LD',
        message: 'Review before publishing on your page.',
      });
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === card.id ? null : prev));
      }, 2200);
    } catch {
      notify({
        tone: 'error',
        title: 'Copy failed',
        message: 'Select the JSON-LD block manually to copy it.',
      });
    }
  };

  if (!project.brand.name.trim() || project.answers.length === 0) {
    return (
      <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8">
        <div className="max-w-xl space-y-3">
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            No visibility gaps to turn into content briefs yet
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Content briefs are built deterministically from captured AI answers — zero AI
            guesswork. Add your brand setup and capture or paste a few answers to generate page
            outlines, competitor terms, and FAQ schema snippets.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            {!project.brand.name.trim() ? (
              <button
                type="button"
                onClick={onGoToSetup}
                className="ui-btn-lift inline-flex min-h-[38px] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                Go to Setup
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoToAnswers}
                className="ui-btn-lift inline-flex min-h-[38px] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                Capture or paste answers
              </button>
            )}
            {onLoadMock && (
              <button
                type="button"
                onClick={onLoadMock}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Try with sample data</span>
              </button>
            )}
          </div>
        </div>
      </MotionSurface>
    );
  }

  if (briefCards.length === 0) {
    return (
      <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8">
        <div className="max-w-xl space-y-2">
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            No open visibility gaps in the current answers
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Your brand was mentioned consistently with your key facts across the captured answers.
            Test more buyer questions in Run or paste answers from additional assistants to spot new
            opportunities.
          </p>
        </div>
      </MotionSurface>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Gap Type Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter content briefs by gap type"
          className="flex flex-wrap items-center gap-1.5"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            const count = counts[opt.id];
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(opt.id)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{opt.label}</span>
                <span className="font-mono-data text-[11px] text-[var(--text-muted)]">{count}</span>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          Rule-based briefs · 0 AI credits used
        </p>
      </div>

      {/* Brief Cards */}
      <div className="space-y-5">
        {visibleCards.map((card, idx) => {
          const schemaOpen = Boolean(expandedSchemaIds[card.id]);
          const isCopied = copiedId === card.id;

          return (
            <MotionSurface
              key={card.id}
              delay={Math.min(idx * 0.04, 0.16)}
              className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6"
            >
              {/* Top Meta & Actions */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
                <div className="space-y-1.5 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span
                      className={`font-medium ${
                        card.gapType === 'competitor_named_brand_absent'
                          ? 'text-[var(--signal-absent)]'
                          : card.gapType === 'key_facts_missing'
                            ? 'text-[var(--signal-caution)]'
                            : 'text-[var(--accent)]'
                      }`}
                    >
                      {card.gapLabel}
                    </span>
                    <span aria-hidden="true" className="text-[var(--border-strong)]">
                      /
                    </span>
                    <span className="font-medium text-[var(--text-secondary)]">
                      Recommended: {card.recommendedPageLabel}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    {card.headline}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Target buyer question:{' '}
                    <span className="font-medium text-[var(--text-primary)]">
                      &ldquo;{card.targetQuestion}&rdquo;
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {card.evidenceAnswerIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onInspectEvidence(
                          card.targetQuestion,
                          card.evidenceAnswerIds,
                          `${card.gapLabel} — ${card.evidenceAnswerIds.length} linked ${
                            card.evidenceAnswerIds.length === 1 ? 'answer' : 'answers'
                          }`
                        )
                      }
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
                    >
                      <FileSearch className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>
                        Inspect evidence ({card.evidenceAnswerIds.length})
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onAskAdvisor(
                        `Help me plan the ${card.recommendedPageLabel.toLowerCase()} for "${card.targetQuestion}" based on my observed gap (${card.headline}).`
                      )
                    }
                    className="ui-btn-lift inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ask Advisor</span>
                  </button>
                </div>
              </div>

              {/* 2-Column Editorial Detail Grid */}
              <div className="grid gap-6 py-4 lg:grid-cols-2">
                {/* Left Column: Heading Outline + FAQ Ideas */}
                <div className="space-y-4">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Heading outline
                    </h4>
                    <ol className="mt-2 space-y-1.5 text-xs text-[var(--text-primary)]">
                      {card.headingOutline.map((heading, hIdx) => (
                        <li key={hIdx} className="flex items-start gap-2">
                          <span className="font-mono-data text-[11px] text-[var(--text-muted)] shrink-0 mt-0.5">
                            {hIdx === 0 ? 'H1' : `H2.${hIdx}`}
                          </span>
                          <span>{heading}</span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      FAQ questions to answer directly
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[var(--text-secondary)]">
                      {card.faqIdeas.map((q, qIdx) => (
                        <li key={qIdx} className="flex items-start gap-2">
                          <span className="font-mono-data text-[11px] text-[var(--accent)] shrink-0">
                            Q{qIdx + 1}
                          </span>
                          <span className="text-[var(--text-primary)]">{q}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Right Column: Terms AI Answers Used + Competitor Source Domains */}
                <div className="space-y-4">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Terms AI answers used
                    </h4>
                    {card.termsUsed.length > 0 ? (
                      <div className="mt-2 divide-y divide-[var(--border-hairline)] rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                        {card.termsUsed.map((term) => (
                          <div
                            key={term.phrase}
                            className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs"
                          >
                            <span className="font-medium text-[var(--text-primary)] truncate">
                              {term.phrase}
                            </span>
                            <span className="font-mono-data text-[11px] text-[var(--text-muted)] shrink-0">
                              {term.answerCount}{' '}
                              {term.answerCount === 1 ? 'answer' : 'answers'}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        Capture more answers mentioning competitors to extract recurring answer
                        phrases.
                      </p>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Source domains cited in answers
                    </h4>
                    {card.competitorCitationDomains.length > 0 ? (
                      <ul className="mt-2 space-y-1 text-xs">
                        {card.competitorCitationDomains.map((dom) => (
                          <li
                            key={dom.domain}
                            className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                          >
                            <span className="font-mono-data text-[var(--text-primary)]">
                              {dom.domain}
                            </span>
                            <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                              {dom.answerCount}{' '}
                              {dom.answerCount === 1 ? 'citation' : 'citations'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        No external URLs were cited in these captured answers.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* FAQPage JSON-LD Snippet Drawer + Disclaimer */}
              <div className="border-t border-[var(--border-hairline)] pt-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSchemaIds((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Code2 className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>FAQPage JSON-LD starter snippet</span>
                    {schemaOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopySchema(card)}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--signal-present)]" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy JSON-LD</span>
                      </>
                    )}
                  </button>
                </div>

                {schemaOpen && (
                  <pre className="max-h-60 overflow-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono-data text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    <code>{card.faqSchemaJsonLd}</code>
                  </pre>
                )}

                <p className="text-[11px] text-[var(--text-muted)]">
                  {card.disclaimer || BRIEF_DISCLAIMER}
                </p>
              </div>
            </MotionSurface>
          );
        })}
      </div>

      {/* Honest Search-Volume Footer Note */}
      <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-secondary)]">
        {BRIEF_SEARCH_VOLUME_NOTE}
      </div>
    </div>
  );
}
