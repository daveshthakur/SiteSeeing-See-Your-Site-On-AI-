import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Upload } from 'lucide-react';
import type { AuditRun } from '../../analysis/types.ts';
import { api } from '../api/client.ts';

interface ReportsViewProps {
  runs: AuditRun[];
  activeRunId: string | null;
  onWorkspaceImported: () => Promise<void>;
}

function downloadBlob(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function ReportsView({ runs, activeRunId, onWorkspaceImported }: ReportsViewProps) {
  const [selectedRunId, setSelectedRunId] = useState<string>(activeRunId ?? runs[0]?.id ?? '');
  const [markdown, setMarkdown] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selectedRunId && runs[0]) {
      setSelectedRunId(runs[0].id);
    } else if (selectedRunId && !runs.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(runs[0]?.id ?? '');
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    if (!selectedRunId) {
      setMarkdown('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getMarkdownReport(selectedRunId)
      .then((res) => {
        if (!cancelled) setMarkdown(res.markdown);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to generate report.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRunId]);

  const handleCopy = async () => {
    if (!markdown) return;
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access was blocked by the browser. Use Download .md instead.');
    }
  };

  const handleDownloadMd = () => {
    if (!markdown || !selectedRunId) return;
    downloadBlob(`siteseeing-report-${selectedRunId}.md`, markdown, 'text/markdown;charset=utf-8');
  };

  const handleDownloadRunJson = async () => {
    if (!selectedRunId) return;
    try {
      const data = await api.getRunJsonReport(selectedRunId);
      downloadBlob(
        `siteseeing-run-${selectedRunId}.json`,
        JSON.stringify(data, null, 2),
        'application/json;charset=utf-8'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export JSON report.');
    }
  };

  const handleExportWorkspace = async () => {
    try {
      const data = await api.getWorkspaceJsonExport();
      downloadBlob(
        `siteseeing-workspace-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(data, null, 2),
        'application/json;charset=utf-8'
      );
      setStatusMessage('Workspace backup downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export workspace.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      await api.importWorkspaceJson(parsed);
      await onWorkspaceImported();
      setStatusMessage('Workspace imported successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid SiteSeeing workspace JSON file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Auditable reports &amp; backup
          </h1>
          <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
            Every exported report includes raw counts, answer mode tags, unedited transcripts,
            methodology formulas, and honest-limits disclosures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportWorkspace}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Backup workspace JSON</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import JSON</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>

      {statusMessage && (
        <p role="status" className="text-xs text-[var(--signal-present)]">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-[var(--signal-absent)]">
          {error}
        </p>
      )}

      {runs.length === 0 ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            No runs to export yet
          </h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Run a visibility check or paste answers first, then return here to copy or download
            shareable Markdown and JSON audit reports.
          </p>
        </section>
      ) : (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="report-run-select" className="text-xs font-medium text-[var(--text-muted)]">
                Run
              </label>
              <select
                id="report-run-select"
                value={selectedRunId}
                onChange={(e) => setSelectedRunId(e.target.value)}
                className="min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label} ({r.answers.length} answers)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!markdown}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-45"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--signal-present)]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Markdown</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadMd}
                disabled={!markdown}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download .md</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadRunJson}
                disabled={!selectedRunId}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-45"
              >
                <span>Download .json</span>
              </button>
            </div>
          </div>

          <div className="mt-5">
            {loading ? (
              <p className="font-mono-data text-xs text-[var(--text-muted)]">Generating report…</p>
            ) : (
              <pre className="font-mono-data max-h-[620px] overflow-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-5 text-xs leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                {markdown}
              </pre>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
