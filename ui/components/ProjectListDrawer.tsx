import { useEffect, useRef, useState } from 'react';
import { Check, Copy, FolderPlus, LogIn, Pencil, Trash2, X } from 'lucide-react';
import type { FirestoreProjectDoc } from '../firebase/repository.ts';

export interface ProjectSummaryItem {
  doc: FirestoreProjectDoc;
  promptCount: number;
  answerCount: number;
}

interface ProjectListDrawerProps {
  open: boolean;
  isSignedIn: boolean;
  activeProjectId: string | null;
  projects: ProjectSummaryItem[];
  busyProjectId: string | null;
  onClose: () => void;
  onSignIn: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string) => Promise<void>;
  onRenameProject: (projectId: string, nextName: string) => Promise<void>;
  onDuplicateProject: (projectId: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
}

export function ProjectListDrawer({
  open,
  isSignedIn,
  activeProjectId,
  projects,
  busyProjectId,
  onClose,
  onSignIn,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
}: ProjectListDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setLocalError('Enter a project name before creating.');
      return;
    }
    setCreating(true);
    try {
      await onCreateProject(trimmed);
      setNewProjectName('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setCreating(false);
    }
  };

  const handleRenameSubmit = async (projectId: string) => {
    setLocalError(null);
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setLocalError('Project name cannot be empty.');
      return;
    }
    try {
      await onRenameProject(projectId, trimmed);
      setRenamingId(null);
      setRenameDraft('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to rename project.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-list-title"
        className="flex h-full w-full max-w-[540px] flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-5 sm:px-6">
          <div>
            <h2
              id="project-list-title"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              Projects
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {isSignedIn
                ? `${projects.length} saved ${projects.length === 1 ? 'project' : 'projects'} in your private Firestore account.`
                : 'Guest mode stores one workspace in memory until you sign in.'}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close Projects panel"
            className="inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-6 space-y-6">
          {!isSignedIn ? (
            <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <p className="font-display text-lg font-medium text-[var(--text-primary)]">
                Sign in to save and manage multiple projects
              </p>
              <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                Right now you are working in Guest mode. When you sign in with Google, your
                current guest project (brand setup, target prompts, and pasted answers) is
                automatically migrated into your private account.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSignIn();
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : (
            <>
              {/* Create new project form */}
              <form
                onSubmit={handleCreate}
                className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3"
              >
                <label
                  htmlFor="new-project-name"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Create a new project
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="new-project-name"
                    type="text"
                    maxLength={120}
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="e.g. Acme Analytics Q4"
                    className="min-h-[38px] flex-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={creating}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{creating ? 'Creating…' : 'Create'}</span>
                  </button>
                </div>
                {localError && (
                  <p role="alert" className="text-xs text-[var(--signal-absent)]">
                    {localError}
                  </p>
                )}
              </form>

              {/* Saved projects list */}
              {projects.length === 0 ? (
                <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] p-6 text-center text-sm text-[var(--text-muted)]">
                  No saved projects yet. Create one above or complete Setup to save automatically.
                </div>
              ) : (
                <ul className="space-y-3">
                  {projects.map(({ doc: item, promptCount, answerCount }) => {
                    const isActive = item.id === activeProjectId;
                    const isBusy = busyProjectId === item.id;
                    const isRenaming = renamingId === item.id;
                    const isConfirmingDelete = confirmDeleteId === item.id;

                    return (
                      <li
                        key={item.id}
                        className={`rounded-[var(--radius-lg)] border p-4 transition-colors duration-150 ${
                          isActive
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        {isRenaming ? (
                          <div className="space-y-2.5">
                            <label
                              htmlFor={`rename-${item.id}`}
                              className="block text-xs text-[var(--text-muted)]"
                            >
                              Rename project
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                id={`rename-${item.id}`}
                                type="text"
                                maxLength={120}
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                className="min-h-[36px] flex-1 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRenameSubmit(item.id)}
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingId(null);
                                  setRenameDraft('');
                                }}
                                className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectProject(item.id);
                                  onClose();
                                }}
                                className="min-w-0 flex-1 text-left cursor-pointer group"
                              >
                                <div className="flex flex-wrap items-baseline gap-2">
                                  <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                                    {item.name}
                                  </span>
                                  {isActive && (
                                    <span className="font-mono-data text-[11px] text-[var(--accent)]">
                                      Active
                                    </span>
                                  )}
                                </div>
                                <p className="font-mono-data mt-1 text-[11px] text-[var(--text-muted)]">
                                  {item.brandName ? item.brandName : 'Brand not set'}
                                  {item.domain ? ` · ${item.domain}` : ''} · {promptCount}{' '}
                                  {promptCount === 1 ? 'prompt' : 'prompts'} · {answerCount}{' '}
                                  {answerCount === 1 ? 'answer' : 'answers'}
                                </p>
                              </button>
                            </div>

                            {isConfirmingDelete ? (
                              <div className="rounded-[var(--radius-md)] border border-[var(--signal-absent)]/40 bg-[var(--bg-canvas)] p-3 space-y-2.5">
                                <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                                  Permanently delete <strong>{item.name}</strong> along with its{' '}
                                  <span className="font-mono-data">{promptCount}</span>{' '}
                                  {promptCount === 1 ? 'prompt' : 'prompts'} and{' '}
                                  <span className="font-mono-data">{answerCount}</span>{' '}
                                  {answerCount === 1 ? 'answer' : 'answers'}? This cannot be undone.
                                </p>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setConfirmDeleteId(null);
                                      void onDeleteProject(item.id);
                                    }}
                                    className="min-h-[34px] rounded-[var(--radius-sm)] bg-[var(--signal-absent)] px-3 py-1 text-xs font-semibold text-white dark:text-[#121417] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                  >
                                    {isBusy ? 'Deleting…' : 'Confirm delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="min-h-[34px] rounded-[var(--radius-sm)] border border-[var(--border-hairline)] px-3 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5 text-xs">
                                {!isActive && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      onSelectProject(item.id);
                                      onClose();
                                    }}
                                    className="rounded-[var(--radius-sm)] border border-[var(--border-strong)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                                  >
                                    Open
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setConfirmDeleteId(null);
                                    setRenamingId(item.id);
                                    setRenameDraft(item.name);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                  <span>Rename</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void onDuplicateProject(item.id)}
                                  className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  <span>{isBusy ? 'Working…' : 'Duplicate'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRenamingId(null);
                                    setConfirmDeleteId(item.id);
                                  }}
                                  className="ml-auto inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-[var(--signal-absent)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
