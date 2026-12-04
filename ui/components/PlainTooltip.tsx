import { useId, useState, type ReactNode } from 'react';
import { HelpCircle } from 'lucide-react';

interface PlainTooltipProps {
  label: string;
  explanation: string;
  children?: ReactNode;
}

/**
 * Plain-English hover + keyboard-focus tooltip for technical stats terms inside /app.
 */
export function PlainTooltip({ label, explanation, children }: PlainTooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <span
      className="relative inline-flex items-center gap-1"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {children ?? <span>{label}</span>}
      <button
        type="button"
        aria-describedby={open ? tooltipId : undefined}
        aria-label={`${label}: ${explanation}`}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--accent)] focus-visible:text-[var(--accent)] cursor-pointer"
      >
        <HelpCircle className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 w-56 -translate-x-1/2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] font-normal leading-snug text-[var(--text-primary)] shadow-lg"
        >
          {explanation}
        </span>
      )}
    </span>
  );
}
