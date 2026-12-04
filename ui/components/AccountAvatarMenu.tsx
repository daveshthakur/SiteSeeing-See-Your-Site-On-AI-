import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LayoutDashboard, LogOut, Settings, ShieldCheck } from 'lucide-react';
import { toSafeHttpUrl } from '../../analysis/urlSafety.ts';

interface AccountAvatarMenuProps {
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  busy?: boolean;
  onOpenSettings?: () => void;
  onOpenPrivacy?: () => void;
  onOpenWorkspace?: () => void;
  onSignOut: () => void;
}

function getInitials(displayName: string | null, email: string | null): string {
  const source = (displayName || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/**
 * Post-sign-in user avatar dropdown menu displaying Google photo (with monogram fallback),
 * Settings trigger, optional Workspace shortcut, and Sign out.
 */
export function AccountAvatarMenu({
  displayName,
  email,
  photoURL,
  busy = false,
  onOpenSettings,
  onOpenPrivacy,
  onOpenWorkspace,
  onSignOut,
}: AccountAvatarMenuProps) {
  const [open, setOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const initials = getInitials(displayName, email);
  const label = displayName || email || 'Signed-in account';
  const safePhotoUrl = toSafeHttpUrl(photoURL);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${label}`}
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border p-0.5 pr-2 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 ${
          open
            ? 'border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
        }`}
      >
        {safePhotoUrl && !imgError ? (
          <img
            src={safePhotoUrl}
            alt={label}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-7 w-7 rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-soft)] font-mono-data text-[11px] font-semibold text-[var(--accent)]"
          >
            {initials}
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 text-[var(--text-secondary)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-60 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl z-50"
        >
          <div className="border-b border-[var(--border-hairline)] px-3 py-2.5">
            {displayName && (
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {displayName}
              </p>
            )}
            {email && (
              <p className="truncate text-[11px] text-[var(--text-muted)]">{email}</p>
            )}
          </div>

          <div className="mt-1 space-y-0.5">
            {onOpenWorkspace && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenWorkspace();
                }}
                className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <LayoutDashboard className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Open workspace</span>
              </button>
            )}

            {onOpenSettings && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                <span>Settings</span>
              </button>
            )}

            {onOpenPrivacy && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenPrivacy();
                }}
                className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                <span>Privacy &amp; delete data</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--signal-absent)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
