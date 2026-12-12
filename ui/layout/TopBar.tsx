import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookOpen,
  Download,
  HelpCircle,
  Home,
  LogIn,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
} from 'lucide-react';
import { AccountAvatarMenu } from '../components/AccountAvatarMenu.tsx';
import { BrandMark } from '../components/BrandMark.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { useMotionPreference, type MotionPreference } from '../theme/MotionProvider.tsx';

export type NavTab =
  | 'dashboard'
  | 'setup'
  | 'run'
  | 'answers'
  | 'improve'
  | 'reports'
  | 'methodology';

interface TopBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onGoToLanding: () => void;
  onExportJson: () => void;
  onImportFile: (file: File) => void;
  canExport: boolean;
  isMockMode: boolean;
  onLoadMock: () => void;
  onClearMock: () => void;
  userEmail: string | null;
  userDisplayName: string | null;
  userPhotoURL: string | null;
  authReady: boolean;
  authBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenPrivacy?: () => void;
  onGoToAbout?: () => void;
}

const PRIMARY_NAV_ITEMS: Array<{ id: Exclude<NavTab, 'methodology'>; label: string }> = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'setup', label: 'Setup' },
  { id: 'run', label: 'Run' },
  { id: 'answers', label: 'Answers' },
  { id: 'improve', label: 'Improve' },
  { id: 'reports', label: 'Reports' },
];

const MOTION_OPTIONS: Array<{ value: MotionPreference; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'calm', label: 'Calm' },
  { value: 'off', label: 'Off' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onGoToLanding,
  onExportJson,
  onImportFile,
  canExport,
  isMockMode,
  onLoadMock,
  onClearMock,
  userEmail,
  userDisplayName,
  userPhotoURL,
  authReady,
  authBusy,
  onSignIn,
  onSignOut,
  onOpenPrivacy,
  onGoToAbout,
}: TopBarProps) {
  const {
    preference: motionPref,
    setPreference: setMotionPref,
    easeSettle,
    durationFast,
    isOff,
  } = useMotionPreference();

  const [scrolled, setScrolled] = useState(false);
  const [openMenu, setOpenMenu] = useState<'help' | 'settings' | null>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  // Scroll progress bar (scaleX transform-only) + header scrolled state
  useEffect(() => {
    let rafId = 0;

    const updateScroll = () => {
      rafId = 0;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      setScrolled(scrollTop > 8);

      const docHeight =
        document.documentElement.scrollHeight - document.documentElement.clientHeight;
      const ratio = docHeight > 0 ? Math.max(0, Math.min(1, scrollTop / docHeight)) : 0;
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    };

    const onScroll = () => {
      if (rafId === 0) rafId = requestAnimationFrame(updateScroll);
    };

    updateScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [activeTab]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onImportFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setOpenMenu(null);
  };

  return (
    <header
      className={`sticky top-0 z-30 transition-[background-color,border-color,box-shadow,backdrop-filter] duration-200 ${
        scrolled
          ? 'border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/90 backdrop-blur-md shadow-[0_1px_12px_-6px_rgba(0,0,0,0.22)]'
          : 'border-b border-[var(--border-hairline)]/70 bg-[var(--bg-canvas)]/95'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
        {/* Zone 1: SiteSeeing BrandMark */}
        <button
          type="button"
          onClick={() => onSelectTab('dashboard')}
          className="cursor-pointer whitespace-nowrap shrink-0 rounded-[var(--radius-sm)] py-1 transition-opacity duration-150 hover:opacity-90"
          aria-label="SiteSeeing home"
        >
          <BrandMark />
        </button>

        {/* Zone 2: Exactly 5 tabs (Overview, Setup, Run, Answers, Reports) */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-5 lg:gap-6">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-4 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                  isActive
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
                {isActive &&
                  (isOff ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
                    />
                  ) : (
                    <motion.span
                      layoutId="siteseeing-nav-underline"
                      aria-hidden="true"
                      transition={{ duration: durationFast, ease: easeSettle }}
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
                    />
                  ))}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Visible System/Light/Dark toggle, Help, Settings, Sign in / Avatar Menu */}
        <div ref={menuContainerRef} className="relative flex items-center gap-1.5 shrink-0">
          {/* Visible 3-way Theme Toggle */}
          <ThemeToggle compact />

          {/* Help Menu */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'help'}
              aria-label="Help menu"
              onClick={() => setOpenMenu((m) => (m === 'help' ? null : 'help'))}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border px-2 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                openMenu === 'help' || activeTab === 'methodology'
                  ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Help</span>
            </button>

            {openMenu === 'help' && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-56 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onSelectTab('methodology');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>Methodology &amp; limits</span>
                </button>
                {onGoToAbout && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      onGoToAbout();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <User className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>About the builder</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onGoToLanding();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Home className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back to landing page</span>
                </button>
              </div>
            )}
          </div>

          {/* Settings Menu (Motion, Theme mirror, Import, Export, Mock Mode) */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'settings'}
              aria-label="Workspace settings"
              onClick={() => setOpenMenu((m) => (m === 'settings' ? null : 'settings'))}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border px-2 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                openMenu === 'settings'
                  ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Settings</span>
            </button>

            {openMenu === 'settings' && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-64 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 shadow-xl z-50 space-y-3"
              >
                {/* Motion Preference */}
                <div>
                  <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                    Motion
                  </span>
                  <div
                    role="group"
                    aria-label="Motion setting"
                    className="mt-1.5 grid grid-cols-3 gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 text-xs"
                  >
                    {MOTION_OPTIONS.map((opt) => {
                      const active = motionPref === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setMotionPref(opt.value)}
                          className={`rounded-[3px] py-1 font-medium cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Theme Preference Mirror */}
                <div>
                  <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                    Theme
                  </span>
                  <div className="mt-1.5">
                    <ThemeToggle className="w-full justify-between" />
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-2 space-y-1">
                  {isMockMode ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onClearMock();
                      }}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>Exit demo data</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onLoadMock();
                      }}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>Load demo data</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Import project JSON</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canExport}
                    onClick={() => {
                      setOpenMenu(null);
                      onExportJson();
                    }}
                    className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export project JSON</span>
                  </button>

                  {onOpenPrivacy && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenPrivacy();
                      }}
                      className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Privacy &amp; account data</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Import SiteSeeing project JSON"
            />
          </div>

          {/* Account Avatar Menu (after sign-in) or compact Sign in button */}
          {authReady &&
            (userEmail ? (
              <AccountAvatarMenu
                displayName={userDisplayName}
                email={userEmail}
                photoURL={userPhotoURL}
                busy={authBusy}
                onOpenSettings={() => setOpenMenu('settings')}
                onOpenPrivacy={onOpenPrivacy}
                onSignOut={onSignOut}
              />
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignIn}
                className="ui-btn-lift inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Sign in</span>
              </button>
            ))}
        </div>
      </div>

      {/* Mobile navigation strip (exactly 5 tabs) */}
      <div className="flex md:hidden items-center border-t border-[var(--border-hairline)] px-4">
        <nav aria-label="Mobile navigation" className="flex items-center gap-5 overflow-x-auto">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative min-h-[42px] py-2.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                {item.label}
                {isActive &&
                  (isOff ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
                    />
                  ) : (
                    <motion.span
                      layoutId="siteseeing-mobile-nav-underline"
                      aria-hidden="true"
                      transition={{ duration: durationFast, ease: easeSettle }}
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
                    />
                  ))}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Scroll progress bar */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-[2px] w-full overflow-hidden bg-transparent"
      >
        <div
          ref={progressBarRef}
          className="h-full w-full origin-left bg-[var(--accent)] opacity-85 will-change-transform"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>
    </header>
  );
}
