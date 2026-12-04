import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { SignInPanel } from '../components/SignInPanel.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

interface SignInPageProps {
  busy: boolean;
  succeeded: boolean;
  errorMessage: string | null;
  errorCode: string | null;
  onContinueWithGoogle: () => void;
  onTryDemo: () => void;
  onBackToLanding: () => void;
}

/**
 * Dedicated #/signin route displaying the same split-card SignInPanel
 * with a slim header containing the BrandMark, visible System/Light/Dark ThemeToggle,
 * and a back link to the landing page.
 */
export function SignInPage({
  busy,
  succeeded,
  errorMessage,
  errorCode,
  onContinueWithGoogle,
  onTryDemo,
  onBackToLanding,
}: SignInPageProps) {
  return (
    <div className="landing-root relative flex min-h-screen flex-col overflow-x-clip">
      <div
        aria-hidden="true"
        className="landing-noise pointer-events-none fixed inset-0 z-0"
      />

      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={onBackToLanding}
            aria-label="SiteSeeing home"
            className="cursor-pointer whitespace-nowrap shrink-0"
          >
            <BrandMark />
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Back to home</span>
              <span className="sm:hidden">Home</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-16">
        <SignInPanel
          busy={busy}
          succeeded={succeeded}
          errorMessage={errorMessage}
          errorCode={errorCode}
          onContinueWithGoogle={onContinueWithGoogle}
          onTryDemo={onTryDemo}
        />
      </main>
    </div>
  );
}
