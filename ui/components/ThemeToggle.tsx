import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '../theme/ThemeProvider.tsx';

interface ThemeToggleProps {
  /** Compact mode shows icons on small screens and labels from sm/lg upward to protect 360px headers */
  compact?: boolean;
  className?: string;
}

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  title: string;
  Icon: typeof Monitor;
}> = [
  { value: 'system', label: 'System', title: 'Match system theme', Icon: Monitor },
  { value: 'light', label: 'Light', title: 'Light theme', Icon: Sun },
  { value: 'dark', label: 'Dark', title: 'Dark theme', Icon: Moon },
];

/**
 * Visible 3-way segmented theme selector (System / Light / Dark).
 * Renders cleanly on every page header without clipping at 360px.
 */
export function ThemeToggle({ compact = false, className = '' }: ThemeToggleProps) {
  const { preference, setPreference } = useTheme();

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className={`inline-flex shrink-0 items-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px] ${className}`}
    >
      {OPTIONS.map(({ value, label, title, Icon }) => {
        const active = preference === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={`${label} theme`}
            title={title}
            onClick={() => setPreference(value)}
            className={`inline-flex min-h-[28px] items-center justify-center gap-1 rounded-[4px] px-2 py-1 font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 ${
              active
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.12)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon
              className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[var(--accent)]' : ''}`}
              aria-hidden="true"
            />
            <span className={compact ? 'hidden xl:inline' : 'hidden sm:inline'}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
