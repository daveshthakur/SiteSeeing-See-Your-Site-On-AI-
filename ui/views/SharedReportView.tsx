import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, CalendarClock, Lock, ShieldCheck } from 'lucide-react';
import type { PublicShareView } from '../../server/shareStore.ts';
import { BrandMark } from '../components/BrandMark.tsx';

interface SharedReportViewProps {
  token: string;
  onGoToLanding: () => void;
}

function formatDate(iso: string | null): string {
  if (!iso) return 'No expiry';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Read-only public report viewer for #/report/:token.
 * - Fetches sanitized summary from GET /api/public/reports/:token (no auth required)
 * - Injects <meta name="robots" content="noindex, nofollow" /> while mounted
 * - Renders strictly plain text with zero owner email or private notes
 */
export function SharedReportView({ token, onGoToLanding }: SharedReportViewProps) {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<PublicShareView | null>(null);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    fetch(`/api/public/reports/${encodeURIComponent(token)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as PublicShareView & { error?: string };
        if (!active) return;
        if (!res.ok || !body.report) {
          setErrorMsg(
            body.error || 'This shared report link is invalid, expired, or has been revoked.'
          );
          setData(null);
          return;
        }
        setData(body);
      })
      .catch(() => {
        if (!active) return;
        setErrorMsg('Could not load this shared report right now. Please try again.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <BrandMark />
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
              <Lock className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
              <span>Read-only shared report</span>
            </span>
            <button
              type="button"
              onClick={onGoToLanding}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open SiteSeeing</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-10">
        {loading && (
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-sm text-[var(--text-secondary)]">
            Loading shared visibility report…
          </div>
        )}

        {!loading && errorMsg && (
          <div
            role="alert"
            className="rounded-[var(--radius-lg)] border border-[var(--signal-absent)]/40 bg-[var(--bg-surface)] p-8"
          >
            <div className="flex items-start gap-3">
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0 text-[var(--signal-absent)]"
                aria-hidden="true"
              />
              <div>
                <h1 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Report link unavailable
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {errorMsg}
                </p>
                <button
                  type="button"
                  onClick={onGoToLanding}
                  className="mt-5 inline-flex min-h-[38px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <span>Go to SiteSeeing</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {!loading && data && (
          <div className="space-y-6">
            {/* Report Header */}
            <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="font-mono-data text-xs text-[var(--accent)]">
                    AI Visibility Summary
                  </p>
                  <h1 className="font-display mt-1 text-2xl font-medium text-[var(--text-primary)] sm:text-3xl">
                    {data.report.brandName}
                  </h1>
                  {data.report.domain && (
                    <p className="font-mono-data mt-1 text-xs text-[var(--text-secondary)]">
                      {data.report.domain}
                    </p>
                  )}
                </div>
                <div className="space-y-1 text-right text-xs text-[var(--text-muted)]">
                  <p>
                    Analyzed answers:{' '}
                    <span className="font-mono-data font-medium text-[var(--text-primary)]">
                      {data.report.totalAnswers}
                    </span>
                  </p>
                  <p>Generated: {formatDate(data.report.generatedAt)}</p>
                  {data.expiresAt && (
                    <p className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Expires {formatDate(data.expiresAt)}</span>
                    </p>
                  )}
                </div>
              </div>

              {data.report.summarySentences.length > 0 && (
                <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Key takeaways
                  </h2>
                  <ul className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
                    {data.report.summarySentences.map((line, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Per-Engine Breakdown */}
            {data.report.byEngine.length > 0 && (
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h2 className="font-display text-lg font-medium text-[var(--text-primary)]">
                  By AI engine
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                        <th className="py-2 pr-4 font-medium">Engine</th>
                        <th className="py-2 pr-4 font-medium">Brand named</th>
                        <th className="py-2 font-medium">Margin of error</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {data.report.byEngine.map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                            {row.engineLabel}
                          </td>
                          <td className="font-mono-data py-2.5 pr-4 text-[var(--text-primary)]">
                            {row.successes} of {row.total}
                          </td>
                          <td className="font-mono-data py-2.5 text-[var(--text-secondary)]">
                            {row.lowPct}%–{row.highPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Competitor Comparison */}
            {data.report.competitors.length > 0 && (
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h2 className="font-display text-lg font-medium text-[var(--text-primary)]">
                  Competitor comparison
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                        <th className="py-2 pr-4 font-medium">Brand</th>
                        <th className="py-2 pr-4 font-medium">Named</th>
                        <th className="py-2 font-medium">Avg first position</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {data.report.competitors.map((comp, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                            {comp.name}
                            {comp.isOwnBrand ? ' (Brand)' : ''}
                          </td>
                          <td className="font-mono-data py-2.5 pr-4 text-[var(--text-primary)]">
                            {comp.successes} of {comp.total}
                          </td>
                          <td className="font-mono-data py-2.5 text-[var(--text-secondary)]">
                            {comp.avgFirstPosition !== null
                              ? `#${comp.avgFirstPosition.toFixed(1)}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Prompt Stability */}
            {data.report.byPrompt.length > 0 && (
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h2 className="font-display text-lg font-medium text-[var(--text-primary)]">
                  Buyer questions
                </h2>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                        <th className="py-2 pr-4 font-medium">Question</th>
                        <th className="py-2 pr-4 font-medium">Named</th>
                        <th className="py-2 pr-4 font-medium">Stability</th>
                        <th className="py-2 font-medium">Key facts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {data.report.byPrompt.map((p, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 pr-4 text-[var(--text-primary)]">{p.promptText}</td>
                          <td className="font-mono-data py-2.5 pr-4 text-[var(--text-primary)] whitespace-nowrap">
                            {p.successes} of {p.total}
                          </td>
                          <td className="py-2.5 pr-4 text-[var(--text-secondary)] whitespace-nowrap">
                            {p.stability}
                          </td>
                          <td className="font-mono-data py-2.5 text-[var(--text-secondary)] whitespace-nowrap">
                            {p.coveredFactsCount} of {p.totalKeyFacts}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {data.report.realityCheck && (
              <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-secondary)]">
                <p className="font-semibold text-[var(--text-primary)]">
                  Reality check (API vs real chat)
                </p>
                <p className="mt-1 leading-relaxed">{data.report.realityCheck.driftStatement}</p>
              </section>
            )}

            <footer className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-4 py-3 text-xs text-[var(--text-muted)]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>
                Read-only summary shared via SiteSeeing. Small samples carry wide statistical
                uncertainty; private notes and account emails are never included in shared links.
              </span>
            </footer>
          </div>
        )}
      </main>
    </div>
  );
}
