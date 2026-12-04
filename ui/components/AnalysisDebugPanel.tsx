import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  brandDomainCited,
  detectMentions,
  domainsFrom,
  extractUrls,
  firstPosition,
  keyFactsCovered,
  rate,
  stability,
  wilson95,
} from '../../analysis/engine.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { ModeTag } from './ModeTag.tsx';

interface AnalysisDebugPanelProps {
  project: SightlineProject;
}

function fmtPct(decimal: number): string {
  return `${(decimal * 100).toFixed(1)}%`;
}

export function AnalysisDebugPanel({ project }: AnalysisDebugPanelProps) {
  const [open, setOpen] = useState<boolean>(project.answers.length > 0);
  const [selectedAnswerId, setSelectedAnswerId] = useState<string>(
    project.answers[0]?.id ?? ''
  );
  const [showRawJson, setShowRawJson] = useState(false);

  useEffect(() => {
    if (project.answers.length === 0) {
      setSelectedAnswerId('');
      return;
    }
    if (!project.answers.some((a) => a.id === selectedAnswerId)) {
      setSelectedAnswerId(project.answers[0].id);
    }
  }, [project.answers, selectedAnswerId]);

  const selectedAnswer = useMemo(
    () => project.answers.find((a) => a.id === selectedAnswerId) ?? null,
    [project.answers, selectedAnswerId]
  );

  const output = useMemo(() => {
    if (!selectedAnswer) return null;

    const mentions = detectMentions(
      selectedAnswer.text,
      project.brand.name,
      project.brand.aliases
    );
    const position = firstPosition(
      selectedAnswer.text,
      project.brand.name,
      project.brand.competitors,
      project.brand.aliases
    );
    const urls = extractUrls(selectedAnswer.text);
    const domains = domainsFrom(urls);
    const domainCited = brandDomainCited(urls, project.brand.domain);
    const facts = keyFactsCovered(selectedAnswer.text, project.brand.keyFacts);

    // Prompt-level aggregates across all saved answers for the same prompt
    const promptSamples = project.answers.filter(
      (a) => a.promptId === selectedAnswer.promptId
    );
    const mentionBooleans = promptSamples.map(
      (a) => detectMentions(a.text, project.brand.name, project.brand.aliases).mentioned
    );
    const mentionSuccesses = mentionBooleans.filter(Boolean).length;
    const mentionRate = rate(mentionSuccesses, mentionBooleans.length);
    const mentionWilson = wilson95(mentionSuccesses, mentionBooleans.length);
    const mentionStability = stability(mentionBooleans);

    return {
      mentions,
      firstPosition: position,
      urls,
      domains,
      brandDomainCited: domainCited,
      keyFactsCovered: facts,
      promptAggregates: {
        promptText: selectedAnswer.promptText,
        sampleCount: promptSamples.length,
        mentionBooleans,
        rate: mentionRate,
        wilson95: mentionWilson,
        stability: mentionStability,
      },
    };
  }, [selectedAnswer, project.answers, project.brand]);

  return (
    <section
      aria-labelledby="phase1b-debug-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="phase1b-debug-body"
        className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left cursor-pointer hover:bg-[var(--bg-subtle)]/40 transition-colors duration-150"
      >
        <div>
          <h2
            id="phase1b-debug-heading"
            className="font-display text-lg font-medium text-[var(--text-primary)]"
          >
            Phase 1B Analysis Debug Panel (temporary)
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Inspect raw pure-function outputs for any saved pasted answer.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-secondary)] shrink-0">
          <span>{open ? 'Hide' : 'Inspect'}</span>
          {open ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
      </button>

      {open && (
        <div
          id="phase1b-debug-body"
          className="border-t border-[var(--border-hairline)] px-6 py-5 space-y-6"
        >
          {project.answers.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">
              No saved answers yet. Add at least one pasted answer on the Answers tab (or import a
              project JSON) to inspect analysis outputs here.
            </p>
          ) : (
            <>
              <div>
                <label
                  htmlFor="debug-answer-select"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Select saved answer to analyze
                </label>
                <select
                  id="debug-answer-select"
                  value={selectedAnswerId}
                  onChange={(e) => setSelectedAnswerId(e.target.value)}
                  className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                >
                  {project.answers.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.engineLabel} #{a.sampleNumber} ({a.mode}) — {a.promptText}
                    </option>
                  ))}
                </select>
              </div>

              {selectedAnswer && output && (
                <div className="space-y-6">
                  {/* Provenance strip */}
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {selectedAnswer.engineLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-data">Sample #{selectedAnswer.sampleNumber}</span>
                    <span aria-hidden="true">·</span>
                    <ModeTag mode={selectedAnswer.mode} showPrefix />
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-data">
                      {new Date(selectedAnswer.capturedAt).toLocaleString()}
                    </span>
                  </div>

                  {/* Function outputs grid */}
                  <dl className="grid grid-cols-1 gap-4 border-t border-[var(--border-hairline)] pt-5 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        detectMentions
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        {output.mentions.mentioned
                          ? `true (${output.mentions.count} ${
                              output.mentions.count === 1 ? 'match' : 'matches'
                            })`
                          : 'false (0 matches)'}
                      </dd>
                      {output.mentions.matches.length > 0 && (
                        <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                          Matched:{' '}
                          {output.mentions.matches
                            .map((m) => `"${m.matchedText}" @${m.startIndex}`)
                            .join(', ')}
                        </p>
                      )}
                    </div>

                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        firstPosition
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        {output.firstPosition === null ? 'null' : `#${output.firstPosition}`}
                      </dd>
                      <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                        {output.firstPosition === null
                          ? 'Brand not mentioned in this answer.'
                          : output.firstPosition === 1
                            ? 'Brand appeared first (or alone).'
                            : `${output.firstPosition - 1} tracked competitor(s) appeared earlier.`}
                      </p>
                    </div>

                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        brandDomainCited
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        {String(output.brandDomainCited)}
                      </dd>
                      <p className="font-mono-data mt-1.5 text-xs text-[var(--text-secondary)]">
                        {output.urls.length} URL{output.urls.length === 1 ? '' : 's'} ·{' '}
                        {output.domains.length} domain{output.domains.length === 1 ? '' : 's'}
                      </p>
                    </div>

                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        rate (same prompt)
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        {output.promptAggregates.rate.successes} of{' '}
                        {output.promptAggregates.rate.total} (
                        {fmtPct(output.promptAggregates.rate.rate)})
                      </dd>
                      <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                        Mention rate across all saved samples for this prompt.
                      </p>
                    </div>

                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        wilson95 (same prompt)
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        [{fmtPct(output.promptAggregates.wilson95.low)},{' '}
                        {fmtPct(output.promptAggregates.wilson95.high)}]
                      </dd>
                      <p className="font-mono-data mt-1.5 text-xs text-[var(--text-secondary)]">
                        raw: {output.promptAggregates.wilson95.low.toFixed(4)} –{' '}
                        {output.promptAggregates.wilson95.high.toFixed(4)}
                      </p>
                    </div>

                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <dt className="font-mono-data text-xs text-[var(--text-muted)]">
                        stability (same prompt)
                      </dt>
                      <dd className="font-mono-data mt-1.5 text-base font-medium text-[var(--text-primary)]">
                        {output.promptAggregates.stability}
                      </dd>
                      <p className="font-mono-data mt-1.5 text-xs text-[var(--text-secondary)]">
                        n = {output.promptAggregates.sampleCount} (needs ≥ 3 to classify)
                      </p>
                    </div>
                  </dl>

                  {/* URLs & Domains detail */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <p className="font-mono-data text-xs text-[var(--text-muted)]">
                        extractUrls &amp; domainsFrom
                      </p>
                      {output.urls.length === 0 ? (
                        <p className="mt-2 text-xs text-[var(--text-secondary)]">
                          No URLs found in this answer.
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-1 text-xs text-[var(--text-secondary)]">
                          {output.urls.map((u) => (
                            <li key={u} className="font-mono-data break-all">
                              {u}
                            </li>
                          ))}
                        </ul>
                      )}
                      {output.domains.length > 0 && (
                        <p className="font-mono-data mt-2 border-t border-[var(--border-hairline)] pt-2 text-xs text-[var(--text-muted)]">
                          Domains: {output.domains.join(', ')}
                        </p>
                      )}
                    </div>

                    {/* Key facts covered detail */}
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                      <p className="font-mono-data text-xs text-[var(--text-muted)]">
                        keyFactsCovered ({output.keyFactsCovered.covered.length} of{' '}
                        {output.keyFactsCovered.details.length})
                      </p>
                      {output.keyFactsCovered.details.length === 0 ? (
                        <p className="mt-2 text-xs text-[var(--text-secondary)]">
                          No key facts configured in Setup.
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 text-xs">
                          {output.keyFactsCovered.details.map((d) => (
                            <li key={d.fact} className="flex items-start justify-between gap-2">
                              <span
                                className={
                                  d.matched
                                    ? 'text-[var(--text-primary)]'
                                    : 'text-[var(--text-muted)]'
                                }
                              >
                                {d.fact}
                              </span>
                              <span
                                className={`font-mono-data shrink-0 ${
                                  d.matched
                                    ? 'text-[var(--signal-present)]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {d.matchType}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Raw JSON toggle */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowRawJson((v) => !v)}
                      aria-expanded={showRawJson}
                      className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      {showRawJson ? 'Hide raw JSON payload' : 'Show raw JSON payload'}
                    </button>
                    {showRawJson && (
                      <pre className="font-mono-data mt-2 max-h-[320px] overflow-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {JSON.stringify(output, null, 2)}
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
