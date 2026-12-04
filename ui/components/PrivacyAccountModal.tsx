import { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, Trash2, X } from 'lucide-react';

interface PrivacyAccountModalProps {
  open: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  userEmail: string | null;
  getIdToken: () => Promise<string | null>;
  onAccountDataDeleted: () => Promise<void> | void;
  onClearLocalGuestData?: () => void;
}

/**
 * Privacy & Account Data dialog:
 * - Lists the exact data SiteSeeing stores (matching Firestore, server quota/share stores, and localStorage)
 * - Lets signed-in users permanently delete all of their account data via DELETE /api/account/data
 * - Lets guest users clear local browser draft data
 */
export function PrivacyAccountModal({
  open,
  onClose,
  isSignedIn,
  userEmail,
  getIdToken,
  onAccountDataDeleted,
  onClearLocalGuestData,
}: PrivacyAccountModalProps) {
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [guestCleared, setGuestCleared] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmText('');
      setErrorMsg(null);
      setGuestCleared(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const canDelete = confirmText.trim().toUpperCase() === 'DELETE' && !busy;

  const handleDeleteAccountData = async () => {
    if (!canDelete) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setErrorMsg('Please sign in again before deleting your account data.');
        return;
      }

      const response = await fetch('/api/account/data', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        deleted?: boolean;
        error?: string;
      };

      if (!response.ok || !payload.deleted) {
        setErrorMsg(
          payload.error || 'Could not delete your account data right now. Please try again.'
        );
        return;
      }

      await onAccountDataDeleted();
      onClose();
    } catch {
      setErrorMsg('Could not reach the server to delete your account data. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop-scrim)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="relative max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-soft)] text-[var(--accent)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="privacy-modal-title"
                className="font-display text-lg font-medium text-[var(--text-primary)]"
              >
                Privacy &amp; your account data
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Exactly what SiteSeeing stores and how to delete it.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close privacy dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Exact inventory of stored data */}
        <div className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--text-secondary)]">
          <h3 className="font-semibold text-[var(--text-primary)]">What we store</h3>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>
              <strong className="text-[var(--text-primary)]">Account profile:</strong> your Google
              display name, email address, and profile photo URL (only when you sign in).
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">Workspace records:</strong> your
              projects, brand &amp; competitor lists, target questions, pasted or Gemini-generated
              AI answers, Page Check results, Advisor chat turns, and saved fixes—all isolated to
              your account.
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">Daily usage counters:</strong>{' '}
              server-side counts of your daily Gemini answers, Page Checks, and Advisor messages
              (kept up to 14 days to enforce fair-use quotas).
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">Shared report links (optional):</strong>{' '}
              if you create a share link, we store a read-only summary with no owner email or
              private notes. You can revoke any link at any time.
            </li>
            <li>
              <strong className="text-[var(--text-primary)]">Local browser storage:</strong> your
              theme, motion setting, and unsigned guest drafts stay in your browser.
            </li>
          </ul>

          <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-3">
            <p className="font-medium text-[var(--text-primary)]">What we never store or log</p>
            <p className="mt-1">
              We never post to your Google account, never log your email, answer text, Advisor
              messages, or credentials in server logs, and never sell or share your workspace data.
            </p>
          </div>
        </div>

        {/* Account data deletion section */}
        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
          {isSignedIn ? (
            <div className="rounded-[var(--radius-md)] border border-[var(--signal-absent)]/35 bg-[var(--signal-absent-soft)] p-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--signal-absent)]"
                  aria-hidden="true"
                />
                <div className="text-xs leading-relaxed">
                  <p className="font-semibold text-[var(--text-primary)]">
                    Delete all my account data
                  </p>
                  <p className="mt-1 text-[var(--text-secondary)]">
                    Permanently deletes your profile{userEmail ? ` (${userEmail})` : ''}, all
                    projects, questions, saved answers, Page Checks, Advisor history, daily quota
                    records, and active share links, then signs you out. This cannot be undone.
                  </p>
                </div>
              </div>

              <div className="mt-3 space-y-2.5">
                <label className="block text-xs font-medium text-[var(--text-primary)]">
                  Type <span className="font-mono-data font-semibold">DELETE</span> to confirm
                  <input
                    type="text"
                    value={confirmText}
                    disabled={busy}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="DELETE"
                    autoComplete="off"
                    className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--signal-absent)] focus:outline-none"
                  />
                </label>

                {errorMsg && (
                  <p role="alert" className="text-xs font-medium text-[var(--signal-absent)]">
                    {errorMsg}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onClose}
                    className="min-h-[34px] rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!canDelete}
                    onClick={() => void handleDeleteAccountData()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--signal-absent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busy ? 'Deleting…' : 'Delete all my data'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-3.5 text-xs">
              <div>
                <p className="font-medium text-[var(--text-primary)]">Guest mode</p>
                <p className="mt-0.5 text-[var(--text-secondary)]">
                  {guestCleared
                    ? 'Local guest workspace drafts have been cleared from this browser.'
                    : 'You are not signed in—nothing is stored on our servers for your guest session.'}
                </p>
              </div>
              {onClearLocalGuestData && !guestCleared && (
                <button
                  type="button"
                  onClick={() => {
                    onClearLocalGuestData();
                    setGuestCleared(true);
                  }}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--signal-absent)]" aria-hidden="true" />
                  <span>Clear local drafts</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
