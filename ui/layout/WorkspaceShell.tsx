import { useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  FolderKanban,
  LogIn,
  WifiOff,
  X,
} from 'lucide-react';
import type { SightlineProject } from '../../analysis/types.ts';
import type { NavTab } from './TopBar.tsx';

interface WorkspaceShellProps {
  project: SightlineProject;
  activeTab: NavTab;
  activeProjectName: string | null;
  savedProjectCount: number;
  hasEnteredGuestData: boolean;
  isSignedIn: boolean;
  authReady: boolean;
  authBusy: boolean;
  isOffline: boolean;
  isMockMode: boolean;
  showStaticGrid?: boolean;
  onSelectTab: (tab: NavTab) => void;
  onSignIn: () => void;
  onOpenProjects: () => void;
  banner?: { tone: 'success' | 'error'; message: string } | null;
  onDismissBanner?: () => void;
  children: ReactNode;
}

export function WorkspaceShell({
  project,
  activeTab,
  activeProjectName,
  savedProjectCount,
  hasEnteredGuestData,
  isSignedIn,
  authReady,
  authBusy,
  isOffline,
  isMockMode,
  showStaticGrid = false,
  onSelectTab,
  onSignIn,
  onOpenProjects,
  banner,
  onDismissBanner,
  children,
}: WorkspaceShellProps) {
  const [dismissedSaveHint, setDismissedSaveHint] = useState(false);

  const setupDone = Boolean(project.brand.name && project.prompts.length > 0);
  const answersDone = project.answers.length > 0;
  const resultsReady = setupDone && answersDone;

  const projectLabel = isMockMode
    ? `${project.brand.name} (Demo)`
    : activeProjectName || project.brand.name || 'Workspace';

  // Determine the single contextual Next Step button
  const nextStep: { label: string; tab: NavTab } | null = !setupDone
    ? activeTab === 'setup'
      ? null
      : { label: 'Next step: Setup', tab: 'setup' }
    : !answersDone
      ? activeTab === 'answers' || activeTab === 'run'
        ? null
        : { label: 'Next step: Add answers', tab: 'answers' }
      : activeTab === 'dashboard'
        ? null
        : { label: 'View results', tab: 'dashboard' };

  const steps: Array<{ num: number; label: string; done: boolean; tab: NavTab }> = [
    { num: 1, label: 'Setup', done: setupDone, tab: 'setup' },
    { num: 2, label: 'Answers', done: answersDone, tab: 'answers' },
    { num: 3, label: 'Results', done: resultsReady, tab: 'dashboard' },
  ];

  const showInlineSaveHint =
    authReady && !isSignedIn && !isMockMode && hasEnteredGuestData && !dismissedSaveHint;

  return (
    <div
      className={`min-h-[calc(100vh-58px)] bg-[var(--bg-canvas)] ${
        showStaticGrid ? 'bg-static-grid' : ''
      }`}
    >
      {/* 3-step guided progress tracker bar */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 text-xs sm:px-6">
          {/* Left: Compact Project Switcher + 3-step progress tracker */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              type="button"
              onClick={onOpenProjects}
              className="ui-btn-lift inline-flex min-h-[30px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
            >
              <FolderKanban className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span className="max-w-[150px] truncate">{projectLabel}</span>
              {isSignedIn && (
                <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                  ({savedProjectCount})
                </span>
              )}
            </button>

            <ol aria-label="Setup progress" className="flex items-center gap-2 sm:gap-3">
              {steps.map((step, idx) => (
                <li key={step.num} className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectTab(step.tab)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap group"
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full border font-mono-data text-[10px] transition-colors ${
                        step.done
                          ? 'border-[var(--signal-present)] bg-[var(--signal-present)]/15 text-[var(--signal-present)]'
                          : 'border-[var(--border-strong)] text-[var(--text-muted)] group-hover:border-[var(--accent)] group-hover:text-[var(--accent)]'
                      }`}
                    >
                      {step.done ? <Check className="h-3 w-3" aria-hidden="true" /> : step.num}
                    </span>
                    <span
                      className={
                        step.done
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                      }
                    >
                      {step.label}
                    </span>
                  </button>
                  {idx < steps.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="h-px w-4 bg-[var(--border-strong)] sm:w-6"
                    />
                  )}
                </li>
              ))}
            </ol>
          </div>

          {/* Right: Contextual Next Step CTA */}
          {nextStep && (
            <button
              type="button"
              onClick={() => onSelectTab(nextStep.tab)}
              className="ui-btn-lift inline-flex min-h-[30px] items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{nextStep.label}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Offline warning banner */}
      {isOffline && (
        <div role="alert" className="border-b border-[var(--signal-caution)]/40 bg-[var(--bg-surface)]">
          <div className="mx-auto flex max-w-[1200px] items-center gap-2 px-4 py-2 text-xs text-[var(--signal-caution)] sm:px-6">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              You appear to be offline. Changes cannot sync to Firestore until your connection
              returns.
            </span>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6 sm:py-10">
        {/* Quiet, dismissible inline hint ONLY after guest has entered data */}
        {showInlineSaveHint && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2.5 text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">
                Sign in to save your work
              </span>
              <span>Your current guest project moves automatically into your private account.</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignIn}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
              >
                <LogIn className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                <span>{authBusy ? 'Signing in…' : 'Sign in'}</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss save hint"
                onClick={() => setDismissedSaveHint(true)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {banner && (
          <div
            role={banner.tone === 'error' ? 'alert' : 'status'}
            className={`mb-6 flex items-center justify-between gap-4 rounded-[var(--radius-md)] border px-4 py-3 text-xs ${
              banner.tone === 'error'
                ? 'border-[var(--signal-absent)]/50 bg-[var(--bg-surface)] text-[var(--signal-absent)]'
                : 'border-[var(--signal-present)]/40 bg-[var(--bg-surface)] text-[var(--signal-present)]'
            }`}
          >
            <span>{banner.message}</span>
            {onDismissBanner && (
              <button
                type="button"
                onClick={onDismissBanner}
                className="font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {children}
      </main>
    </div>
  );
}
