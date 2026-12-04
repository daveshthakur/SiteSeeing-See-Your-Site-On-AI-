import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Gauge,
  Globe,
  Loader2,
  LogIn,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react';
import type { PageCheckCategory, PageCheckFinding } from '../../analysis/pageCheck.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { PAGECHECK_DAILY_CAP } from '../../config/limits.ts';
import type { PageSpeedLabData, SavedPageCheckDoc } from '../../server/featureDFirestore.ts';
import { MotionSurface } from './MotionPrimitives.tsx';

interface PageCheckQuotaInfo {
  dateKey: string;
  pageChecksUsed: number;
  pageCheckCap: number;
  pageChecksRemaining: number;
  psiChecksUsed: number;
  psiCap: number;
  psiRemaining: number;
  psiConfigured: boolean;
}

interface PageCheckPanelProps {
  project: SightlineProject;
  projectId: string | null;
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  highlightedFindingId: string | null;
  onSignIn: () => void;
  onGoToSetup: () => void;
  onAskAdvisor: (prompt: string) => void;
}

const CATEGORY_ORDER: Array<{ id: PageCheckCategory; label: string; description: string }> = [
  {
    id: 'content',
    label: 'Content',
    description: 'Title, headings, key facts coverage, Q&A structure, and plain clarity.',
  },
  {
    id: 'technical',
    label: 'Technical',
    description: 'Meta tags, canonical URL, indexability, internal links, robots.txt, and sitemap.',
  },
  {
    id: 'structured_data',
    label: 'Structured data',
    description: 'JSON-LD schema types that help crawlers identify your organization and FAQs.',
  },
];

function formatDomainUrl(domain: string): string {
  const cleaned = domain.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  return cleaned ? `https://${cleaned}/` : '';
}

function severityTextClass(finding: PageCheckFinding): string {
  if (finding.passed) return 'text-[var(--signal-present)]';
  if (finding.severity === 'High') return 'text-[var(--signal-absent)]';
  if (finding.severity === 'Medium') return 'text-[var(--signal-caution)]';
  return 'text-[var(--text-secondary)]';
}

export function PageCheckPanel({
  project,
  projectId,
  isSignedIn,
  isMockMode,
  getIdToken,
  highlightedFindingId,
  onSignIn,
  onGoToSetup,
  onAskAdvisor,
}: PageCheckPanelProps) {
  const allowedDomains = useMemo(() => {
    const list: Array<{ label: string; domain: string; url: string }> = [];
    if (project.brand.domain.trim()) {
      list.push({
        label: project.brand.name.trim() || 'Your domain',
        domain: project.brand.domain.trim(),
        url: formatDomainUrl(project.brand.domain),
      });
    }
    for (const comp of project.brand.competitors) {
      if (comp.domain.trim()) {
        list.push({
          label: comp.name.trim() || comp.domain.trim(),
          domain: comp.domain.trim(),
          url: formatDomainUrl(comp.domain),
        });
      }
    }
    return list;
  }, [project.brand.domain, project.brand.name, project.brand.competitors]);

  const [urlInput, setUrlInput] = useState(() => allowedDomains[0]?.url ?? '');
  const [checks, setChecks] = useState<SavedPageCheckDoc[]>([]);
  const [selectedCheckId, setSelectedCheckId] = useState<string | null>(null);
  const [quota, setQuota] = useState<PageCheckQuotaInfo | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!urlInput && allowedDomains[0]?.url) {
      setUrlInput(allowedDomains[0].url);
    }
  }, [allowedDomains, urlInput]);

  const canRunServerCheck = isSignedIn && !isMockMode && Boolean(projectId);

  const loadHistory = useCallback(async () => {
    if (!canRunServerCheck || !projectId) {
      setChecks([]);
      setQuota(null);
      return;
    }
    setLoadingHistory(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(`/api/page-check?projectId=${encodeURIComponent(projectId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        pageChecks?: SavedPageCheckDoc[];
        quota?: PageCheckQuotaInfo;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Could not load saved page checks.');
        return;
      }
      const loaded = Array.isArray(data.pageChecks) ? data.pageChecks : [];
      setChecks(loaded);
      setSelectedCheckId((prev) => prev ?? loaded[0]?.id ?? null);
      if (data.quota) setQuota(data.quota);
    } catch {
      setErrorMsg('Could not reach the Page Check service.');
    } finally {
      setLoadingHistory(false);
    }
  }, [canRunServerCheck, projectId, getIdToken]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const activeCheck = useMemo(() => {
    if (checks.length === 0) return null;
    if (selectedCheckId) {
      return checks.find((c) => c.id === selectedCheckId) ?? checks[0];
    }
    return checks[0];
  }, [checks, selectedCheckId]);

  const handleRunCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRunServerCheck || !projectId) return;
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setErrorMsg('Enter an https:// page URL from your brand or competitor domain.');
      return;
    }

    setRunning(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Please sign in again to run Page Check.');
        return;
      }
      const res = await fetch('/api/page-check', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ projectId, url: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        pageCheck?: SavedPageCheckDoc;
        quota?: PageCheckQuotaInfo;
        error?: string;
      };
      if (data.quota) setQuota(data.quota);
      if (!res.ok || !data.pageCheck) {
        setErrorMsg(data.error ?? 'Page Check could not complete for this URL.');
        return;
      }
      const created = data.pageCheck;
      setChecks((prev) => [created, ...prev.filter((c) => c.id !== created.id)].slice(0, 10));
      setSelectedCheckId(created.id);
    } catch {
      setErrorMsg('Network error while contacting Page Check. Try again.');
    } finally {
      setRunning(false);
    }
  };

  if (!canRunServerCheck) {
    return (
      <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 sm:p-8">
        <div className="max-w-xl space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent)]">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Server-side HTML audit (zero AI)</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            {isMockMode
              ? 'Page Check runs on your own saved project'
              : 'Sign in and save a project to run Page Check'}
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Page Check fetches a live HTML page on the server (restricted to your project&apos;s
            domain or listed competitor domains) and checks title, meta description, heading
            structure, canonical, robots/sitemap, JSON-LD schema, key facts, and optional Google
            Lighthouse lab data.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            {!isSignedIn ? (
              <button
                type="button"
                onClick={onSignIn}
                className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign in with Google</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoToSetup}
                className="ui-btn-lift inline-flex min-h-[38px] items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                Save project domain in Setup
              </button>
            )}
          </div>
        </div>
      </MotionSurface>
    );
  }

  return (
    <div className="space-y-6">
      {/* URL Input & Allowlist Bar */}
      <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Check a page on your domain or a listed competitor
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Deterministic HTML check (no AI, no 0–100 score). Only hosts matching your project
              domain or competitors in Setup are allowed.
            </p>
          </div>
          <div className="text-right font-mono-data text-xs text-[var(--text-muted)]">
            {quota
              ? `Checks left today: ${quota.pageChecksRemaining} of ${quota.pageCheckCap}`
              : `Daily limit: ${PAGECHECK_DAILY_CAP} checks`}
          </div>
        </div>

        {allowedDomains.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--signal-caution)]/40 bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--text-secondary)]">
            <span>Add your brand domain in Setup before running Page Check.</span>
            <button
              type="button"
              onClick={onGoToSetup}
              className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              Open Setup
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleRunCheck(e)} className="space-y-3">
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <label htmlFor="page-check-url" className="sr-only">
                Page URL to check
              </label>
              <div className="relative flex-1">
                <Globe
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="page-check-url"
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com/pricing"
                  required
                  className="w-full min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] pl-9 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={running || (quota !== null && quota.pageChecksRemaining <= 0)}
                className="ui-btn-lift inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
              >
                {running ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Checking page…</span>
                  </>
                ) : (
                  <span>Run Page Check</span>
                )}
              </button>
            </div>

            {/* Quick Domain Fill Buttons */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <span>Allowed domains:</span>
              {allowedDomains.map((item) => (
                <button
                  key={item.domain}
                  type="button"
                  onClick={() => setUrlInput(item.url)}
                  className="rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono-data text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {item.domain}
                </button>
              ))}
            </div>
          </form>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--signal-absent)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </MotionSurface>

      {/* Saved History Strip */}
      {checks.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)]">Recent checks:</span>
          {checks.map((c) => {
            const selected = activeCheck?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCheckId(c.id)}
                className={`rounded-[var(--radius-sm)] border px-2.5 py-1 font-mono-data text-[11px] cursor-pointer transition-colors ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {c.host} · {new Date(c.checkedAt).toLocaleDateString()}
              </button>
            );
          })}
        </div>
      )}

      {loadingHistory && !activeCheck && (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-6">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Loading saved page checks…</span>
        </div>
      )}

      {/* Active Page Check Results */}
      {activeCheck && (
        <div className="space-y-6">
          {/* Plain Counts Summary (NO 0-100 Score) */}
          <MotionSurface className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div className="min-w-0">
                <p className="font-mono-data text-xs text-[var(--text-primary)] truncate">
                  {activeCheck.url}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Checked {new Date(activeCheck.checkedAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onAskAdvisor(
                    `Explain my latest page check for ${activeCheck.url} and tell me what to fix first.`
                  )
                }
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Explain with Advisor</span>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">High severity</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--signal-absent)]">
                  {activeCheck.highCount}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Medium</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--signal-caution)]">
                  {activeCheck.mediumCount}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Low</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--text-secondary)]">
                  {activeCheck.lowCount}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Passed</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--signal-present)]">
                  {activeCheck.passedCount}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Words</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
                  {activeCheck.wordCount.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Internal links</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
                  {activeCheck.internalLinkCount}
                </span>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--text-muted)]">Image alt %</span>
                <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
                  {activeCheck.imageAltPercent === null ? 'n/a' : `${activeCheck.imageAltPercent}%`}
                </span>
              </div>
            </div>
          </MotionSurface>

          {/* Grouped Findings: Content, Technical, Structured data */}
          {CATEGORY_ORDER.map((group) => {
            const items = activeCheck.findings.filter((f) => f.category === group.id);
            if (items.length === 0) return null;

            return (
              <section
                key={group.id}
                aria-labelledby={`pagecheck-group-${group.id}`}
                className="space-y-3"
              >
                <div>
                  <h3
                    id={`pagecheck-group-${group.id}`}
                    className="font-display text-sm font-semibold text-[var(--text-primary)]"
                  >
                    {group.label}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">{group.description}</p>
                </div>

                <div className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                  {items.map((finding) => {
                    const isHighlighted = highlightedFindingId === finding.id;
                    return (
                      <div
                        key={finding.id}
                        className={`p-4 sm:p-5 space-y-2 transition-colors ${
                          isHighlighted ? 'bg-[var(--bg-subtle)]' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`font-mono-data text-[11px] font-semibold uppercase tracking-wide ${severityTextClass(
                                finding
                              )}`}
                            >
                              {finding.passed ? 'Passed' : finding.severity}
                            </span>
                            <span className="text-sm font-semibold text-[var(--text-primary)]">
                              {finding.title}
                            </span>
                            {finding.isHeuristic && (
                              <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                                (heuristic)
                              </span>
                            )}
                          </div>

                          {!finding.passed && (
                            <button
                              type="button"
                              onClick={() =>
                                onAskAdvisor(
                                  `How should I fix the "${finding.title}" page check finding on ${activeCheck.url}?`
                                )
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer shrink-0"
                            >
                              <MessageSquare className="h-3 w-3" aria-hidden="true" />
                              <span>Ask Advisor</span>
                            </button>
                          )}
                        </div>

                        <div className="grid gap-2 text-xs sm:grid-cols-3 pt-1">
                          <div>
                            <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                              What we saw
                            </span>
                            <p className="mt-0.5 text-[var(--text-primary)] break-words">
                              {finding.whatWeSaw}
                            </p>
                          </div>
                          <div>
                            <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                              Why it matters
                            </span>
                            <p className="mt-0.5 text-[var(--text-secondary)]">
                              {finding.whyItMatters}
                            </p>
                          </div>
                          <div>
                            <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                              Suggested fix
                            </span>
                            <p className="mt-0.5 text-[var(--text-primary)]">
                              {finding.suggestedFix}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {/* Optional Google Lighthouse Lab Data Card */}
          <LighthouseCard lighthouse={activeCheck.lighthouse} />
        </div>
      )}
    </div>
  );
}

function LighthouseCard({ lighthouse }: { lighthouse: PageSpeedLabData | null }) {
  if (!lighthouse || lighthouse.status !== 'ok') {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Gauge className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          <span>Google Lighthouse lab data</span>
        </div>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          {lighthouse?.message || 'Google Lighthouse lab data is not available right now.'}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            {lighthouse.label}
          </h3>
        </div>
        <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
          {lighthouse.cached ? '24h cached' : 'Mobile lab run'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-4 border-y border-[var(--border-hairline)] py-3">
        <div>
          <span className="block text-[11px] text-[var(--text-muted)]">Performance</span>
          <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
            {lighthouse.performance ?? 'n/a'}
          </span>
        </div>
        <div>
          <span className="block text-[11px] text-[var(--text-muted)]">Accessibility</span>
          <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
            {lighthouse.accessibility ?? 'n/a'}
          </span>
        </div>
        <div>
          <span className="block text-[11px] text-[var(--text-muted)]">SEO</span>
          <span className="font-mono-data text-lg font-semibold text-[var(--text-primary)]">
            {lighthouse.seo ?? 'n/a'}
          </span>
        </div>
      </div>

      {lighthouse.opportunities.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Top opportunities
          </h4>
          <ul className="space-y-1.5 text-xs">
            {lighthouse.opportunities.map((opp, idx) => (
              <li
                key={idx}
                className="flex flex-wrap items-baseline justify-between gap-2 text-[var(--text-primary)]"
              >
                <span className="font-medium">{opp.title}</span>
                <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                  {opp.detail}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-xs text-[var(--signal-present)]">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>No major Lighthouse lab opportunities flagged on this run.</span>
        </div>
      )}
    </div>
  );
}
