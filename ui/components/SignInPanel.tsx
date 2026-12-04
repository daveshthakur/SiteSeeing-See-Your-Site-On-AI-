import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark.tsx';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';

interface SignInPanelProps {
  busy: boolean;
  succeeded: boolean;
  errorMessage: string | null;
  errorCode: string | null;
  onContinueWithGoogle: () => void;
  onTryDemo: () => void;
  onClose?: () => void;
  showCloseButton?: boolean;
}

const BENEFITS = [
  'Save your projects',
  'Keep your daily quota across devices',
  'Share reports',
] as const;

/**
 * Split-card Sign-In panel used in both SignInModal and the direct #/signin route.
 * - Left: SiteSeeing mark, plain promise, and the 3 plain-English benefits.
 * - Right: Single official 'Continue with Google' button, loading/error/popup-blocked/success states,
 *   data-scope reassurance, Terms/Privacy inline sheet, and 'Try with demo data, no sign-in'.
 */
export function SignInPanel({
  busy,
  succeeded,
  errorMessage,
  errorCode,
  onContinueWithGoogle,
  onTryDemo,
  onClose,
  showCloseButton = false,
}: SignInPanelProps) {
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);

  const isPopupBlocked =
    errorCode === 'auth/popup-blocked' ||
    Boolean(errorMessage && errorMessage.toLowerCase().includes('popup'));

  return (
    <div className="relative w-full max-w-[780px] overflow-hidden rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.45)]">
      {showCloseButton && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign-in dialog"
          className="absolute top-3.5 right-3.5 z-20 inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-transparent text-[var(--text-secondary)] hover:border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12">
        {/* Left Column: Product promise & 3 plain benefits */}
        <div className="flex flex-col justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 p-6 sm:p-8 md:col-span-6 md:border-r md:border-b-0">
          <div>
            <BrandMark />
            <h2
              id="signin-dialog-title"
              className="font-display mt-6 text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-[26px] leading-snug"
            >
              Keep your AI visibility checks in one private workspace
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              Sign in once with Google. Your first sign-in creates your account automatically—no
              passwords or separate sign-up form.
            </p>

            <ul className="mt-6 space-y-3" aria-label="Benefits of signing in">
              {BENEFITS.map((benefit) => (
                <li
                  key={benefit}
                  className="flex items-start gap-2.5 text-sm font-medium text-[var(--text-primary)]"
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-8 flex items-center gap-2 border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-muted)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>Guest work is automatically migrated when you sign in.</span>
          </div>
        </div>

        {/* Right Column: Official Google button, states, privacy note, and demo bypass */}
        <div className="flex flex-col justify-between p-6 sm:p-8 md:col-span-6">
          <div>
            <p className="font-mono-data text-xs text-[var(--accent)]">Google account</p>
            <h3 className="font-display mt-1.5 text-xl font-medium text-[var(--text-primary)]">
              Sign in to SiteSeeing
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Continue with your Google account to save projects and run live checks.
            </p>

            <div className="mt-6">
              <GoogleSignInButton
                onClick={onContinueWithGoogle}
                busy={busy}
                succeeded={succeeded}
              />
            </div>

            {/* Success transition feedback */}
            {succeeded && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--signal-present)]/40 bg-[var(--signal-present-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--signal-present)]"
              >
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Signed in. Opening your Overview workspace…</span>
              </div>
            )}

            {/* Error & Popup-blocked recovery panel */}
            {errorMessage && !succeeded && (
              <div
                role="alert"
                className="mt-4 rounded-[var(--radius-md)] border border-[var(--signal-absent)]/40 bg-[var(--signal-absent-soft)] p-3.5 text-xs"
              >
                <div className="flex items-start gap-2 text-[var(--signal-absent)]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="space-y-1.5">
                    <p className="font-semibold">Could not complete sign-in</p>
                    <p className="leading-relaxed text-[var(--text-primary)]">{errorMessage}</p>
                    {isPopupBlocked && (
                      <p className="leading-relaxed text-[var(--text-secondary)]">
                        Tip: Look for the blocked-popup icon in your browser&apos;s address bar,
                        allow popups for this site, and try again.
                      </p>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onContinueWithGoogle}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                </div>
              </div>
            )}

            {/* Required scope reassurance + Terms & Privacy links */}
            <p className="mt-4 text-xs leading-relaxed text-[var(--text-muted)]">
              We only read your name, email and photo. We never post anything.
            </p>

            <div className="mt-2 flex items-center gap-3 text-xs text-[var(--text-secondary)]">
              <button
                type="button"
                onClick={() => setLegalDoc((cur) => (cur === 'terms' ? null : 'terms'))}
                className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)] cursor-pointer"
              >
                Terms
              </button>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <button
                type="button"
                onClick={() => setLegalDoc((cur) => (cur === 'privacy' ? null : 'privacy'))}
                className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)] cursor-pointer"
              >
                Privacy
              </button>
            </div>

            {/* Inline expandable Terms / Privacy summary (no external popups or dead links) */}
            {legalDoc && (
              <div
                role="region"
                aria-label={legalDoc === 'terms' ? 'Terms summary' : 'Privacy summary'}
                className="mt-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-3 text-xs leading-relaxed text-[var(--text-secondary)]"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {legalDoc === 'terms' ? 'Terms of Use' : 'Privacy Policy'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLegalDoc(null)}
                    aria-label="Close legal note"
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {legalDoc === 'terms' ? (
                  <p>
                    SiteSeeing provides evidence-based AI visibility reports for your own brands
                    and research. You remain responsible for any content you paste or share, and
                    live query runs are subject to daily fair-use quota limits.
                  </p>
                ) : (
                  <p>
                    When you sign in with Google, SiteSeeing stores your display name, email,
                    profile photo URL, your saved projects (brands, competitors, prompts, pasted or
                    Gemini-generated answers, Page Checks, Advisor conversations, and fixes),
                    14-day server-side daily quota counters, and any read-only share links you
                    create (which never include your email or private notes). Your workspace is
                    locked to your account, never logged with answer text or credentials, and you
                    can permanently delete all your account data anytime from Settings or your
                    account menu.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Visible Demo Escape Hatch */}
          <div className="mt-8 border-t border-[var(--border-hairline)] pt-4">
            <button
              type="button"
              onClick={onTryDemo}
              className="group inline-flex w-full items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <ExternalLink className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Try with demo data, no sign-in</span>
              </span>
              <ArrowRight
                className="h-3.5 w-3.5 text-[var(--accent)] transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
