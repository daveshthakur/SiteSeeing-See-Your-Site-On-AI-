import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  Printer,
  Sparkles,
} from 'lucide-react';
import { buildSafeCsv } from '../../analysis/csvSafety.ts';
import {
  buildDashboardReport,
  formatOfCount,
  formatRangePct,
} from '../../analysis/dashboard.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import { buildRealityCheck, buildVarianceMeter } from '../../analysis/variance.ts';
import type { PublicReportPayload } from '../../server/shareStore.ts';
import { PlainTooltip } from '../components/PlainTooltip.tsx';
import { ShareLinksCard } from '../components/ShareLinksCard.tsx';
import { PrimaryActionButton } from '../components/TactileButtons.tsx';
import { useToast } from '../components/ToastProvider.tsx';
import { exportVisibilityReportPdf } from '../reports/exportReportPdf.ts';

interface ClientReportsViewProps {
  project: SightlineProject;
  projectId?: string | null;
  isSignedIn?: boolean;
  isMockMode?: boolean;
  getIdToken?: () => Promise<string | null>;
  onSignIn?: () => void;
  onExportJson: () => void;
  onLoadMock: () => void;
  onGoToSetup: () => void;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project'
  );
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ClientReportsView({
  project,
  projectId = null,
  isSignedIn = false,
  isMockMode = false,
  getIdToken,
  onSignIn,
  onExportJson,
  onLoadMock,
  onGoToSetup,
}: ClientReportsViewProps) {
  const { notify } = useToast();
  const [copied, setCopied] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfDone, setPdfDone] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [showRawMarkdown, setShowRawMarkdown] = useState(false);

  const report = useMemo(() => buildDashboardReport(project), [project]);
  const varianceRows = useMemo(() => buildVarianceMeter(project), [project]);
  const realityCheck = useMemo(() => buildRealityCheck(project), [project]);

  const markdown = useMemo(() => {
    if (!project.brand.name || report.totalAnswers === 0) return '';
    const lines: string[] = [
      `# SiteSeeing Visibility Report — ${project.brand.name}`,
      '',
      `Generated: ${new Date().toISOString().slice(0, 10)}`,
      `Domain: ${project.brand.domain || 'Not configured'}`,
      `Total answers analyzed: ${report.totalAnswers}`,
      '',
      '## Plain-English Summary',
      ...report.summarySentences.map((s) => `- ${s}`),
      '',
      '## Per-Engine Mention Rates',
      '| Engine | Brand Named | 95% Range (Margin of Error) |',
      '| --- | --- | --- |',
      ...report.byEngine.map(
        (e) =>
          `| ${e.engineLabel} | ${formatOfCount(e.mentionRate.successes, e.mentionRate.total)} | ${formatRangePct(e.mentionWilson)} |`
      ),
      '',
      '## Competitor Comparison',
      '| Brand | Mentioned | Avg First Position |',
      '| --- | --- | --- |',
      ...report.competitors.map(
        (c) =>
          `| ${c.name}${c.isOwnBrand ? ' (You)' : ''} | ${formatOfCount(c.mentionRate.successes, c.mentionRate.total)} | ${
            c.avgFirstPosition !== null ? `#${c.avgFirstPosition.toFixed(1)}` : '—'
          } |`
      ),
      '',
      '## Prompt Stability',
      '| Prompt | Mentioned | Stability | Key Facts Covered |',
      '| --- | --- | --- | --- |',
      ...report.byPrompt.map((p) => {
        const vRow = varianceRows.find((r) => r.promptId === p.promptId);
        return `| ${p.promptText.replace(/\|/g, '\\|')} | ${formatOfCount(p.mentionRate.successes, p.mentionRate.total)} | ${
          vRow ? vRow.stabilityDisplay : p.stability
        } | ${p.coveredFacts.length} of ${p.totalKeyFacts} |`;
      }),
    ];

    if (realityCheck.eligibleCount > 0) {
      lines.push(
        '',
        '## Reality Check (Live vs Real Chat)',
        realityCheck.driftStatement
      );
    }

    lines.push(
      '',
      '---',
      '_Note: Small samples carry wide statistical uncertainty. Always inspect raw answers alongside summary rates._'
    );
    return lines.join('\n');
  }, [project, report, varianceRows, realityCheck]);

  const handleDownloadPdf = async () => {
    if (!project.brand.name || report.totalAnswers === 0 || pdfBusy) return;
    setPdfBusy(true);
    setPdfError(null);
    const filename = `siteseeing-report-${slugify(project.brand.name)}.pdf`;
    try {
      await exportVisibilityReportPdf({
        project,
        report,
        varianceRows,
        realityCheck,
        filename,
      });
      setPdfDone(true);
      notify({
        tone: 'success',
        title: 'PDF report downloaded',
        message: filename,
      });
      window.setTimeout(() => setPdfDone(false), 2000);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to generate PDF report right now.';
      setPdfError(msg);
      notify({ tone: 'error', title: 'PDF export failed', message: msg });
    } finally {
      setPdfBusy(false);
    }
  };

  const handlePrintView = () => {
    window.print();
  };

  const handleCopyMarkdown = async () => {
    if (!markdown) return;
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      notify({ tone: 'success', title: 'Copied Markdown', message: 'Report copied to clipboard.' });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify({
        tone: 'warning',
        title: 'Clipboard blocked',
        message: 'Use Download .md or Download Report as PDF instead.',
      });
    }
  };

  const handleDownloadMarkdown = () => {
    if (!markdown) return;
    const filename = `siteseeing-report-${slugify(project.brand.name)}.md`;
    downloadText(filename, markdown, 'text/markdown;charset=utf-8');
  };

  const handleDownloadCsv = () => {
    if (!project.brand.name || report.totalAnswers === 0) return;
    const headers = [
      'Prompt',
      'Engine',
      'Mode',
      'Sample',
      'Captured At',
      'Answer Text',
      'Cited URLs',
      'Note',
    ];
    const rows = project.answers.map((ans) => [
      ans.promptText,
      ans.engineLabel,
      ans.mode,
      ans.sampleNumber,
      ans.capturedAt,
      ans.text,
      (ans.urls ?? []).join(' '),
      ans.note ?? '',
    ]);
    const csv = buildSafeCsv(headers, rows);
    const filename = `siteseeing-answers-${slugify(project.brand.name)}.csv`;
    downloadText(filename, csv, 'text/csv;charset=utf-8');
    notify({ tone: 'success', title: 'CSV exported', message: filename });
  };

  if (!project.brand.name || report.totalAnswers === 0) {
    return (
      <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8">
        <p className="font-mono-data text-xs text-[var(--accent)]">Shareable reports</p>
        <h1 className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)]">
          No report ready yet
        </h1>
        <p className="mt-2 max-w-[64ch] text-sm text-[var(--text-secondary)]">
          Add your brand, prompts, and at least one saved answer to generate a formatted PDF report,
          plain-English Markdown summary, and JSON backup—or load sample data to preview a complete
          report right away.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <PrimaryActionButton type="button" onClick={onLoadMock}>
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>Load demo data</span>
          </PrimaryActionButton>
          <button
            type="button"
            onClick={onGoToSetup}
            className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
          >
            Set up my brand
          </button>
        </div>
      </section>
    );
  }

  const generatedDate = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-8 report-print-root">
      {/* Header & Export Action Bar (hidden on print) */}
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 lg:flex-row lg:items-end">
        <div>
          <p className="font-mono-data text-xs text-[var(--accent)]">
            Client-side deterministic report · {generatedDate}
          </p>
          <h1 className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            {project.brand.name} visibility report
          </h1>
          <p className="mt-2 max-w-[66ch] text-sm text-[var(--text-secondary)]">
            Generated directly from your {report.totalAnswers} saved{' '}
            {report.totalAnswers === 1 ? 'answer' : 'answers'} with raw counts and{' '}
            <PlainTooltip
              label="margin of error (95% range)"
              explanation="Shows the 95% confidence range where the true mention rate could reasonably sit given your sample size."
            />
            .
          </p>
        </div>

        <div className="print-hide flex flex-wrap items-center gap-2 shrink-0">
          <PrimaryActionButton
            type="button"
            disabled={pdfBusy}
            onClick={() => void handleDownloadPdf()}
            succeeded={pdfDone}
            successLabel="PDF downloaded"
            className="min-h-[38px] px-4 py-2 text-xs"
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{pdfBusy ? 'Building PDF…' : 'Download Report as PDF'}</span>
          </PrimaryActionButton>

          <button
            type="button"
            onClick={handlePrintView}
            className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Print</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyMarkdown()}
            className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--signal-present)]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy .md'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>.md</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={onExportJson}
            className="ui-btn-lift inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {pdfError && (
        <div
          role="alert"
          className="print-hide rounded-[var(--radius-md)] border border-[var(--signal-absent)]/50 bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--signal-absent)]"
        >
          {pdfError}
        </div>
      )}

      {/* Printable / Formatted Visibility Report Sheet */}
      <div className="space-y-6">
        {/* Top KPI Summary Strip */}
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <dt className="text-xs text-[var(--text-muted)]">Overall brand mentioned</dt>
            <dd className="font-mono-data mt-1.5 text-2xl font-medium text-[var(--text-primary)]">
              {formatOfCount(report.overallMentionRate.successes, report.overallMentionRate.total)}
            </dd>
            <dd className="font-mono-data mt-1 text-xs text-[var(--text-secondary)]">
              95% range: {formatRangePct(report.overallMentionWilson)}
            </dd>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <dt className="text-xs text-[var(--text-muted)]">
              Own domain cited ({project.brand.domain || 'domain'})
            </dt>
            <dd className="font-mono-data mt-1.5 text-2xl font-medium text-[var(--text-primary)]">
              {formatOfCount(report.overallCitedRate.successes, report.overallCitedRate.total)}
            </dd>
            <dd className="font-mono-data mt-1 text-xs text-[var(--text-secondary)]">
              95% range: {formatRangePct(report.overallCitedWilson)}
            </dd>
          </div>

          <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <dt className="text-xs text-[var(--text-muted)]">Average first position</dt>
            <dd className="font-mono-data mt-1.5 text-2xl font-medium text-[var(--text-primary)]">
              {report.overallAvgFirstPosition !== null
                ? `#${report.overallAvgFirstPosition.toFixed(1)}`
                : '—'}
            </dd>
            <dd className="font-mono-data mt-1 text-xs text-[var(--text-secondary)]">
              {report.overallPositionSampleCount > 0
                ? `Across ${report.overallPositionSampleCount} ${
                    report.overallPositionSampleCount === 1 ? 'mention' : 'mentions'
                  } (#1 = first)`
                : 'No brand mentions yet'}
            </dd>
          </div>
        </dl>

        {/* Plain-English Summary Block */}
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
              01. Executive summary
            </h2>
          </div>
          <div className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {report.summarySentences.map((sentence, idx) => (
              <p key={idx}>{sentence}</p>
            ))}
          </div>
        </section>

        {/* Per-Engine Table */}
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            02. Per-engine mention rates
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">Engine</th>
                  <th className="py-2 pr-4 font-medium">Brand named</th>
                  <th className="py-2 pr-4 font-medium">95% range</th>
                  <th className="py-2 pr-4 font-medium">Domain cited</th>
                  <th className="py-2 font-medium">Modes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {report.byEngine.map((row) => (
                  <tr key={row.engineLabel}>
                    <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                      {row.engineLabel}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-primary)]">
                      {formatOfCount(row.mentionRate.successes, row.mentionRate.total)}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-secondary)]">
                      {formatRangePct(row.mentionWilson)}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-secondary)]">
                      {formatOfCount(row.citedRate.successes, row.citedRate.total)}
                    </td>
                    <td className="font-mono-data py-2.5 text-[var(--text-muted)]">
                      {row.modesPresent.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Competitor Comparison Table */}
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            03. Competitor comparison
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">Brand</th>
                  <th className="py-2 pr-4 font-medium">Mentioned</th>
                  <th className="py-2 pr-4 font-medium">95% range</th>
                  <th className="py-2 pr-4 font-medium">Avg first position</th>
                  <th className="py-2 font-medium">Domain cited</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {report.competitors.map((c) => (
                  <tr
                    key={c.id}
                    className={c.isOwnBrand ? 'bg-[var(--accent-soft)]/45' : undefined}
                  >
                    <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                      {c.name}
                      {c.isOwnBrand && (
                        <span className="ml-1.5 font-mono-data text-[11px] text-[var(--accent)]">
                          (You)
                        </span>
                      )}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-primary)]">
                      {formatOfCount(c.mentionRate.successes, c.mentionRate.total)}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-secondary)]">
                      {formatRangePct(c.mentionWilson)}
                    </td>
                    <td className="font-mono-data py-2.5 pr-4 text-[var(--text-secondary)]">
                      {c.avgFirstPosition !== null ? `#${c.avgFirstPosition.toFixed(1)}` : '—'}
                    </td>
                    <td className="font-mono-data py-2.5 text-[var(--text-secondary)]">
                      {formatOfCount(c.domainCitedRate.successes, c.domainCitedRate.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Prompt Stability Table */}
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            04. Prompt stability &amp; key facts
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                  <th className="py-2 pr-4 font-medium">Prompt</th>
                  <th className="py-2 pr-4 font-medium">Mentioned</th>
                  <th className="py-2 pr-4 font-medium">Stability</th>
                  <th className="py-2 font-medium">Key facts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {report.byPrompt.map((p) => {
                  const vRow = varianceRows.find((r) => r.promptId === p.promptId);
                  return (
                    <tr key={p.promptId}>
                      <td className="py-2.5 pr-4 text-[var(--text-primary)]">{p.promptText}</td>
                      <td className="font-mono-data py-2.5 pr-4 whitespace-nowrap text-[var(--text-primary)]">
                        {formatOfCount(p.mentionRate.successes, p.mentionRate.total)}
                      </td>
                      <td className="font-mono-data py-2.5 pr-4 whitespace-nowrap text-[var(--text-secondary)]">
                        {vRow ? vRow.stabilityDisplay : p.stability}
                      </td>
                      <td className="font-mono-data py-2.5 whitespace-nowrap text-[var(--text-secondary)]">
                        {p.coveredFacts.length} of {p.totalKeyFacts}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Reality Check Section (if eligible) */}
        {realityCheck.eligibleCount > 0 && (
          <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
              05. Reality check (live vs. real chat)
            </h2>
            <p className="mt-2 text-sm text-[var(--text-primary)]">
              {realityCheck.driftStatement}
            </p>
          </section>
        )}

        {/* Honest Limits Footer Note */}
        <p className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-4 py-3 text-xs leading-relaxed text-[var(--text-muted)]">
          Honest limits: Small sample sizes (under 10 answers) carry wide statistical uncertainty.
          Automated API answers can differ from consumer chat apps because consumer apps apply
          hidden instructions, live search heuristics, and memory.
        </p>
      </div>

      {/* Shareable Read-Only Links (hidden on print) */}
      <ShareLinksCard
        projectId={projectId}
        isSignedIn={isSignedIn}
        isMockMode={isMockMode}
        getIdToken={getIdToken ?? (async () => null)}
        onSignIn={onSignIn}
        buildPayload={(): PublicReportPayload => ({
          brandName: project.brand.name,
          domain: project.brand.domain || '',
          totalAnswers: report.totalAnswers,
          generatedAt: new Date().toISOString(),
          summarySentences: report.summarySentences,
          byEngine: report.byEngine.map((e) => ({
            engineLabel: e.engineLabel,
            successes: e.mentionRate.successes,
            total: e.mentionRate.total,
            lowPct: Math.round(e.mentionWilson.low * 100),
            highPct: Math.round(e.mentionWilson.high * 100),
          })),
          competitors: report.competitors.map((c) => ({
            name: c.name,
            isOwnBrand: c.isOwnBrand,
            successes: c.mentionRate.successes,
            total: c.mentionRate.total,
            avgFirstPosition: c.avgFirstPosition,
          })),
          byPrompt: report.byPrompt.map((p) => {
            const vRow = varianceRows.find((r) => r.promptId === p.promptId);
            return {
              promptText: p.promptText,
              successes: p.mentionRate.successes,
              total: p.mentionRate.total,
              stability: vRow ? vRow.stabilityDisplay : p.stability,
              coveredFactsCount: p.coveredFacts.length,
              totalKeyFacts: p.totalKeyFacts,
            };
          }),
          realityCheck:
            realityCheck.eligibleCount > 0
              ? {
                  eligibleCount: realityCheck.eligibleCount,
                  driftStatement: realityCheck.driftStatement,
                }
              : null,
        })}
      />

      {/* Collapsible Markdown Source Preview (hidden on print) */}
      <section className="print-hide rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-medium text-[var(--text-primary)]">
              Raw Markdown source
            </h2>
            <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
              siteseeing-report-{slugify(project.brand.name)}.md
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowRawMarkdown((v) => !v)}
            className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            {showRawMarkdown ? 'Hide Markdown' : 'Show Markdown'}
          </button>
        </div>
        {showRawMarkdown && (
          <pre className="font-mono-data mt-4 max-h-[380px] overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
            {markdown}
          </pre>
        )}
      </section>
    </div>
  );
}
