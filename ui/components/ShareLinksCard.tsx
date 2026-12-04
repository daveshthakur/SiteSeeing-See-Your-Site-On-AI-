import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Copy, Link2, Lock, Trash2 } from 'lucide-react';
import type { OwnerShareSummary, PublicReportPayload } from '../../server/shareStore.ts';
import { useToast } from './ToastProvider.tsx';

interface ShareLinksCardProps {
  projectId: string | null;
  isSignedIn: boolean;
  isMockMode: boolean;
  getIdToken: () => Promise<string | null>;
  buildPayload: () => PublicReportPayload;
  onSignIn?: () => void;
}

const EXPIRY_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: 'Expires in 7 days', value: 7 },
  { label: 'Expires in 30 days', value: 30 },
  { label: 'Expires in 90 days', value: 90 },
  { label: 'No expiry (revoke anytime)', value: null },
];

function formatShortDate(iso: string | null): string {
  if (!iso) return 'No expiry';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function buildShareUrl(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/#/report/${encodeURIComponent(token)}`;
}

/**
 * Owner-only share link manager in Reports:
 * - Creates cryptographically random 192-bit read-only report links with optional expiry
 * - Lists active links for this project and supports instant one-click revocation
 * - Strips owner email and private notes server-side; excluded from search engines
 */
export function ShareLinksCard({
  projectId,
  isSignedIn,
  isMockMode,
  getIdToken,
  buildPayload,
  onSignIn,
}: ShareLinksCardProps) {
  const { notify } = useToast();
  const [expiresInDays, setExpiresInDays] = useState<number | null>(7);
  const [shares, setShares] = useState<OwnerShareSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [revokingToken, setRevokingToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveProjectId = projectId || 'default';

  const loadShares = useCallback(async () => {
    if (!isSignedIn || isMockMode) {
      setShares([]);
      return;
    }
    setLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch(
        `/api/shares?projectId=${encodeURIComponent(effectiveProjectId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) return;
      const body = (await res.json()) as { shares?: OwnerShareSummary[] };
      setShares(Array.isArray(body.shares) ? body.shares : []);
    } catch {
      // Non-fatal background fetch
    } finally {
      setLoading(false);
    }
  }, [isSignedIn, isMockMode, getIdToken, effectiveProjectId]);

  useEffect(() => {
    void loadShares();
  }, [loadShares]);

  const handleCreateShare = async () => {
    if (!isSignedIn || isMockMode || creating) return;
    setCreating(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Sign in to create a shareable link.');
        return;
      }

      const res = await fetch('/api/shares', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          projectId: effectiveProjectId,
          expiresInDays,
          report: buildPayload(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        share?: OwnerShareSummary;
        error?: string;
      };

      if (!res.ok || !body.share) {
        setErrorMsg(body.error || 'Could not create a share link right now.');
        return;
      }

      setShares((prev) => [body.share!, ...prev]);
      const url = buildShareUrl(body.share.token);
      try {
        await navigator.clipboard.writeText(url);
        setCopiedToken(body.share.token);
        window.setTimeout(() => setCopiedToken(null), 2000);
        notify({
          tone: 'success',
          title: 'Share link created & copied',
          message: 'Anyone with this link can view the read-only summary until revoked or expired.',
        });
      } catch {
        notify({
          tone: 'success',
          title: 'Share link created',
          message: 'Copy the link from the list below.',
        });
      }
    } catch {
      setErrorMsg('Could not reach the server to create a share link.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (shareToken: string) => {
    if (revokingToken) return;
    setRevokingToken(shareToken);
    setErrorMsg(null);
    try {
      const idToken = await getIdToken();
      if (!idToken) return;
      const res = await fetch(`/api/shares/${encodeURIComponent(shareToken)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error || 'Could not revoke this share link.');
        return;
      }
      setShares((prev) => prev.filter((s) => s.token !== shareToken));
      notify({
        tone: 'info',
        title: 'Share link revoked',
        message: 'The link is now permanently disabled.',
      });
    } catch {
      setErrorMsg('Could not reach the server to revoke this share link.');
    } finally {
      setRevokingToken(null);
    }
  };

  const handleCopyLink = async (shareToken: string) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(shareToken));
      setCopiedToken(shareToken);
      window.setTimeout(() => setCopiedToken(null), 1800);
    } catch {
      notify({ tone: 'warning', title: 'Clipboard blocked', message: 'Copy the link manually.' });
    }
  };

  return (
    <section
      aria-labelledby="share-links-heading"
      className="print-hide rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <h2
              id="share-links-heading"
              className="font-display text-base font-medium text-[var(--text-primary)]"
            >
              Shareable read-only link
            </h2>
          </div>
          <p className="mt-1 max-w-[64ch] text-xs leading-relaxed text-[var(--text-secondary)]">
            Create a private link with a random unguessable token. Shared views are read-only,
            excluded from search engines, and never include your email address or private notes.
          </p>
        </div>

        {isSignedIn && !isMockMode ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="share-expiry-select">
              Link expiration
            </label>
            <select
              id="share-expiry-select"
              value={expiresInDays === null ? 'never' : String(expiresInDays)}
              onChange={(e) =>
                setExpiresInDays(e.target.value === 'never' ? null : Number(e.target.value))
              }
              disabled={creating}
              className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              {EXPIRY_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.value === null ? 'never' : String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateShare()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{creating ? 'Creating…' : 'Create share link'}</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isMockMode
                ? 'Exit demo mode to create a share link for your own project.'
                : 'Sign in to create revocable share links.'}
            </span>
            {!isSignedIn && onSignIn && (
              <button
                type="button"
                onClick={onSignIn}
                className="rounded-[var(--radius-sm)] border border-[var(--border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                Sign in
              </button>
            )}
          </div>
        )}
      </div>

      {errorMsg && (
        <p role="alert" className="mt-3 text-xs font-medium text-[var(--signal-absent)]">
          {errorMsg}
        </p>
      )}

      {isSignedIn && !isMockMode && (
        <div className="mt-4">
          {loading ? (
            <p className="text-xs text-[var(--text-muted)]">Loading active share links…</p>
          ) : shares.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              No active share links for this project yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)] rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              {shares.map((share) => {
                const url = buildShareUrl(share.token);
                const isCopied = copiedToken === share.token;
                const isRevoking = revokingToken === share.token;
                return (
                  <li
                    key={share.token}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-mono-data truncate text-[11px] text-[var(--text-primary)]">
                        {url}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>Created {formatShortDate(share.createdAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="h-3 w-3" aria-hidden="true" />
                          {share.expiresAt ? `Expires ${formatShortDate(share.expiresAt)}` : 'No expiry'}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(share.token)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                      >
                        {isCopied ? (
                          <Check className="h-3 w-3 text-[var(--signal-present)]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{isCopied ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isRevoking}
                        onClick={() => void handleRevoke(share.token)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--signal-absent)]/40 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--signal-absent)] hover:bg-[var(--signal-absent-soft)] disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>{isRevoking ? 'Revoking…' : 'Revoke'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
